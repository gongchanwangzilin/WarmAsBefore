import { useEffect, useState } from 'react';
import { Card, Field, PageHeader, Row, Sep, Select, TextBtn } from '../../components/kit';
import { PageShell } from '../../components/PageShell';
import { SignalButton } from '../../components/SignalButton';
import type { ScreenProps } from '../types';
import { Actions, Note, SectionTitle, Stack } from './parts';

type WorldCharacter = { name: string; gender: string; personality: string; description: string };

type WorldEntry = {
  id: string;
  title: string;
  description: string;
  idea: string;
  mode: '纯文字' | '带立绘';
  characters: WorldCharacter[];
  /** 库里的真实角色数（worldbook.list 只给数量，编辑器另行计数）。 */
  characterCount?: number;
  /** ISO-8601 创建时间 */
  createdAt?: string;
};

function summaryOf(entry: WorldEntry): string {
  const text = (entry.description.trim() ? entry.description : entry.idea).trim().replace(/\n/g, ' ');
  return text.length <= 80 ? text : `${text.slice(0, 80)}…`;
}

/** worldbook.list 的 mode 是枚举名（TextOnly / WithSprites），卡片上用源码那两张标签。 */
function modeOf(mode: string): '纯文字' | '带立绘' {
  return mode === 'WithSprites' ? '带立绘' : '纯文字';
}

/** 创建时间只读到日子：`2026-11-20`。 */
function dayOf(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/**
 * 世界书：WorldbookPage.xaml 的库（WORLDS）与编辑（EDIT WORLD）两态。
 * 库读 worldbook.list，编辑读 worldbook.get；保存、删除、让 AI 造、AI 润色
 * 分别走 worldbook.save / remove / generate / polish —— 都落到盘上，刷新还在。
 */
export function Worldbook({ bridge, back }: ScreenProps) {
  const [entries, setEntries] = useState<WorldEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState<WorldEntry | null>(null);
  const [aiPrompt, setAiPrompt] = useState('');
  const [mode, setMode] = useState<'纯文字' | '带立绘'>('纯文字');
  const [status, setStatus] = useState('');
  const [editStatus, setEditStatus] = useState('');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState('');
  /** 库读失败的原因：与「一份都没有」分开说。 */
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let alive = true;
    bridge
      .request('worldbook.list', {})
      .then((result) => {
        if (!alive) return;
        setEntries(
          result.worlds.map((world) => ({
            id: world.id,
            title: world.title,
            description: world.description,
            idea: '',
            mode: modeOf(world.mode),
            characters: [],
            characterCount: world.characters,
            createdAt: world.createdAt,
          })),
        );
        setLoaded(true);
      })
      .catch((cause: unknown) => {
        if (!alive) return;
        setLoadError(`世界书列表读不出来：${cause instanceof Error ? cause.message : '宿主没有说明原因'}`);
        setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [bridge]);

  const openEditor = async (entry: WorldEntry, message = '') => {
    setEditStatus(message);
    setStatus('');
    setDirty(false);
    setBusy('open');
    try {
      const { world } = await bridge.request('worldbook.get', { id: entry.id });
      setDraft({
        id: world.id,
        title: world.title,
        description: world.description,
        idea: world.userDescription,
        mode: modeOf(world.mode),
        characters: world.characters.map((c) => ({
          name: c.name,
          gender: c.gender,
          personality: c.personality,
          description: c.description,
        })),
        characterCount: world.characters.length,
        createdAt: world.createdAt,
      });
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : '这份世界书读不出来，宿主没有说明原因。');
    } finally {
      setBusy('');
    }
  };

  /** 编辑里动过什么就记下来：离开时得先问一句，别让这一屏的改动无声消失。 */
  const edit = (next: WorldEntry) => {
    setDraft(next);
    setDirty(true);
  };

  const closeEditor = () => {
    if (dirty && !window.confirm('这一页的改动没有写进盘（宿主还没有保存世界书的方法）。现在离开会丢掉它们。')) return;
    setDraft(null);
    setDirty(false);
  };

  // 新建不落盘：先在编辑器里写好，按「保存」才真写一份（id 传空串 = 新建）。
  const newManual = () => {
    setDraft({ id: '', title: '未命名世界', description: '', idea: '', mode, characters: [] });
    setEditStatus('还没有落盘。写好标题与设定，按「保存」。');
    setStatus('');
    setDirty(false);
  };

  const saveEdit = async () => {
    if (!draft || busy) return;
    const title = draft.title.trim();
    if (title.length === 0) {
      setEditStatus('标题不能空着——存档列表要靠它认出这一份世界。');
      return;
    }
    const characters = draft.characters.filter((c) => c.name.trim().length > 0);
    setBusy('save');
    setEditStatus('');
    try {
      const result = await bridge.request('worldbook.save', {
        id: draft.id.startsWith('w') && draft.characterCount === undefined && !entries.some((e) => e.id === draft.id) ? '' : draft.id,
        title,
        description: draft.description.trim(),
        userDescription: draft.idea.trim(),
        mode: draft.mode === '带立绘' ? 'WithSprites' : 'TextOnly',
        characters: characters.map((c) => ({
          name: c.name.trim(),
          gender: c.gender,
          personality: c.personality,
          description: c.description,
        })),
      });
      const saved: WorldEntry = {
        id: result.world.id,
        title: result.world.title,
        description: result.world.description,
        idea: result.world.userDescription,
        mode: modeOf(result.world.mode),
        characters: result.world.characters.map((c) => ({
          name: c.name,
          gender: c.gender,
          personality: c.personality,
          description: c.description,
        })),
        characterCount: result.world.characters.length,
        createdAt: result.world.createdAt,
      };
      setEntries((list) => {
        const hit = list.findIndex((e) => e.id === saved.id);
        return hit < 0 ? [...list, saved] : list.map((e) => (e.id === saved.id ? saved : e));
      });
      setDraft(null);
      setDirty(false);
      setStatus(result.message);
    } catch (cause) {
      setEditStatus(cause instanceof Error ? cause.message : '这份没有存进去，宿主没有说明原因。');
    } finally {
      setBusy('');
    }
  };

  const remove = async (entry: WorldEntry) => {
    if (busy) return;
    if (!window.confirm(`把「${entry.title}」从盘上删掉？绑定它的存档会回到普通酒馆（只聊天、地图锁上），不可恢复。`)) return;
    setBusy(`remove-${entry.id}`);
    setStatus('');
    try {
      const result = await bridge.request('worldbook.remove', { id: entry.id });
      setEntries((list) => list.filter((e) => e.id !== entry.id));
      setStatus(result.message);
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : '这份没删掉，宿主没有说明原因。');
    } finally {
      setBusy('');
    }
  };

  /** 让 AI 按一句话造一份：造完直接进编辑器，方便改。 */
  const generate = async () => {
    if (busy) return;
    if (aiPrompt.trim().length === 0) {
      setStatus('先写一句你想要什么样的世界。');
      return;
    }
    setBusy('generate');
    setStatus('AI 正在造这个世界…');
    try {
      const result = await bridge.request('worldbook.generate', {
        prompt: aiPrompt.trim(),
        mode: mode === '带立绘' ? 'WithSprites' : 'TextOnly',
      });
      setStatus(result.message);
      setAiPrompt('');
      const world = result.world;
      setDraft({
        id: world.id,
        title: world.title,
        description: world.description,
        idea: world.userDescription,
        mode: modeOf(world.mode),
        characters: world.characters.map((c) => ({
          name: c.name,
          gender: c.gender,
          personality: c.personality,
          description: c.description,
        })),
        characterCount: world.characters.length,
        createdAt: world.createdAt,
      });
      setEntries((list) => [...list.filter((e) => e.id !== world.id), {
        id: world.id,
        title: world.title,
        description: world.description,
        idea: world.userDescription,
        mode: modeOf(world.mode),
        characters: [],
        characterCount: world.characters.length,
        createdAt: world.createdAt,
      }]);
    } catch (cause) {
      setStatus(`没造出来：${cause instanceof Error ? cause.message : '宿主没有说明原因'}`);
    } finally {
      setBusy('');
    }
  };

  /** AI 润色：在已保存的那一份上改，改完把编辑器里的内容换成盘上的新版。 */
  const polish = async () => {
    if (!draft || busy) return;
    setBusy('polish');
    setEditStatus('AI 正在润色…没配模型时会原样保留。');
    try {
      const result = await bridge.request('worldbook.polish', { id: draft.id });
      setEditStatus(result.message);
      const world = result.world;
      setDraft({
        id: world.id,
        title: world.title,
        description: world.description,
        idea: world.userDescription,
        mode: modeOf(world.mode),
        characters: world.characters.map((c) => ({
          name: c.name,
          gender: c.gender,
          personality: c.personality,
          description: c.description,
        })),
        characterCount: world.characters.length,
        createdAt: world.createdAt,
      });
      setDirty(false);
    } catch (cause) {
      setEditStatus(`润色失败：${cause instanceof Error ? cause.message : '宿主没有说明原因'}`);
    } finally {
      setBusy('');
    }
  };

  const setChar = (index: number, patch: Partial<WorldCharacter>) => {
    if (!draft) return;
    edit({
      ...draft,
      characters: draft.characters.map((c, i) => (i === index ? { ...c, ...patch } : c)),
    });
  };

  return (
    <PageShell>
      <PageHeader
        title="世界书"
        subtitle={status || undefined}
        onBack={draft ? closeEditor : back}
        right={
          draft ? null : (
            <TextBtn onClick={newManual}>新建</TextBtn>
          )
        }
      />

      <div className="screen">
        {!draft ? (
          <Stack gap={4}>
            <Stack gap={1}>
              <span className="eyebrow">WORLDS</span>
              <p style={{ margin: 0, fontSize: 'var(--w-size-small)', color: 'var(--w-ink-body)' }}>
                存档绑定的就是这里的一份。可以自己写，也可以让 AI 造一个，再由你改。
              </p>
            </Stack>

            {loadError ? <Note warn>{loadError}</Note> : null}

            <Card>
              <SectionTitle>让 AI 造一个世界</SectionTitle>
              <Field
                multiline
                label="让 AI 造一个世界"
                value={aiPrompt}
                onChange={setAiPrompt}
                placeholder="一句话就够：战后废土上的移动旅馆；或者一座只在雨夜出现的旧城。"
              />
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--w-space-3)' }}>
                <Select
                  label="生成模式"
                  value={mode}
                  options={[
                    { value: '纯文字', label: '纯文字' },
                    { value: '带立绘', label: '带立绘' },
                  ]}
                  onChange={setMode}
                />
                <SignalButton onClick={() => void generate()}>
                  {busy === 'generate' ? '正在造…' : '生成并编辑'}
                </SignalButton>
              </div>
            </Card>

            <Card>
              {entries.map((entry) => {
                const count = entry.characterCount ?? entry.characters.length;
                const day = entry.createdAt ? dayOf(entry.createdAt) : '';
                const bits = [count > 0 ? `${count} 位角色` : '没有角色', entry.mode];
                if (day) bits.push(day);
                return (
                  <div key={entry.id}>
                    <Row
                      title={entry.title || '未命名世界'}
                      desc={
                        <span style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                          {summaryOf(entry) ? <span>{summaryOf(entry)}</span> : null}
                          <span className="cap">{bits.join(' · ')}</span>
                        </span>
                      }
                      right={
                        <Actions>
                          <TextBtn onClick={() => void openEditor(entry)}>编辑</TextBtn>
                          <TextBtn onClick={() => void remove(entry)}>删除</TextBtn>
                        </Actions>
                      }
                    />
                    <Sep />
                  </div>
                );
              })}
              {loaded && entries.length === 0 ? (
                <Stack gap={1}>
                  <SectionTitle>还没有世界书</SectionTitle>
                  <Note>上面写一句，让 AI 造第一个；或者点右上角「新建」自己写。</Note>
                </Stack>
              ) : null}
            </Card>

            <Note>没绑定世界书的存档是普通酒馆：只聊天，地图锁上。绑定之后随时可以换，也可以解绑。</Note>
          </Stack>
        ) : (
          <Stack gap={4}>
            <Stack gap={1}>
              <span className="eyebrow">EDIT WORLD</span>
              <p style={{ margin: 0, fontSize: 'var(--w-size-small)', color: 'var(--w-ink-body)' }}>
                改哪一条都行。保存之后，绑定它的存档在下一次整理记忆时生效。
              </p>
              <Note>
                改完记得按「保存」：保存会把这一份整份写回盘上，角色表也一并替换。
              </Note>
            </Stack>

            <Card>
              <span className="cap">标题</span>
              <Field label="标题" value={draft.title} onChange={(title) => edit({ ...draft, title })} placeholder="给这个世界一个名字" />

              <span className="cap">世界设定</span>
              <Field
                multiline
                label="世界设定"
                value={draft.description}
                onChange={(description) => edit({ ...draft, description })}
                placeholder="这个世界一直成立的事：地理、规则、气氛、势力、日常。不要写具体剧情。"
              />

              <span className="cap">最初的想法</span>
              <Field
                multiline
                label="最初的想法"
                value={draft.idea}
                onChange={(idea) => edit({ ...draft, idea })}
                placeholder="你当初用来生成它的那句话。留着自己看，也方便以后让 AI 重写。"
              />
            </Card>

            <Stack gap={2}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--w-space-3)' }}>
                <SectionTitle>世界里的人</SectionTitle>
                <TextBtn
                  onClick={() =>
                    edit({
                      ...draft,
                      characters: [...draft.characters, { name: '', gender: '女', personality: '', description: '' }],
                    })
                  }
                >
                  添加角色
                </TextBtn>
              </div>

              <Card>
                {draft.characters.map((c, index) => (
                  <div key={index}>
                    <Stack gap={2}>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 76px', gap: 'var(--w-space-3)' }}>
                        <Field label="角色名" value={c.name} onChange={(name) => setChar(index, { name })} placeholder="角色名" />
                        <Field label="性别" value={c.gender} onChange={(gender) => setChar(index, { gender })} placeholder="性别" />
                      </div>
                      <Field
                        label="性格"
                        value={c.personality}
                        onChange={(personality) => setChar(index, { personality })}
                        placeholder="性格（一两句话）"
                      />
                      <Field
                        multiline
                        label="描述"
                        value={c.description}
                        onChange={(description) => setChar(index, { description })}
                        placeholder="外观、背景、在这个世界里的位置"
                      />
                      <Actions>
                        <TextBtn
                          onClick={() =>
                            edit({ ...draft, characters: draft.characters.filter((_, i) => i !== index) })
                          }
                        >
                          移除这个角色
                        </TextBtn>
                      </Actions>
                    </Stack>
                    <Sep />
                  </div>
                ))}
                {draft.characters.length === 0 ? (
                  <Note>这份世界还没有角色。可以只写世界，也可以在这里加几个人。</Note>
                ) : null}
              </Card>
            </Stack>

            {editStatus ? <Note warn>{editStatus}</Note> : null}

            <Actions>
              <SignalButton onClick={() => void saveEdit()}>
                {busy === 'save' ? '正在保存…' : '保存'}
              </SignalButton>
              <TextBtn onClick={() => void polish()}>{busy === 'polish' ? '润色中…' : 'AI 润色'}</TextBtn>
              <span style={{ flex: 1 }} />
              <TextBtn onClick={closeEditor}>取消编辑</TextBtn>
            </Actions>
          </Stack>
        )}
      </div>
    </PageShell>
  );
}
