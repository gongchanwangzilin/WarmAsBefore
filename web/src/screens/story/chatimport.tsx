import { useEffect, useState } from 'react';
import { Card, Field, PageHeader, Select, TextBtn } from '../../components/kit';
import { PageShell } from '../../components/PageShell';
import { SignalButton } from '../../components/SignalButton';
import type { ChatImportPreviewView } from '../../bridge/protocol';
import type { ScreenProps } from '../types';
import { Actions, FootBar, Lead, Note, Stack } from './parts';

type Person = { id: string; name: string };

/**
 * 导入聊天记录：ChatImportPage.xaml 的 01 · PAST 与 02 · READ。
 *
 * 选文件 / 粘贴两条路都走 `chatimport.preview`（宿主里是 ChatLogImportService.Combine）：
 * 它把记录解析成「几段来源 + 几回合 + 初始好感信任」，并把结果暂存。
 * 真正写进记忆与关系网发生在「带回这一局」那一刻 —— `save.new` 带 importChat，
 * 因为新档号要等开局才分配，提前写只会写进上一个档。
 */
export function Chatimport({ bridge, navigate, back }: ScreenProps) {
  const [people, setPeople] = useState<Person[]>([]);
  const [charId, setCharId] = useState('');
  const [pasted, setPasted] = useState('');
  const [preview, setPreview] = useState<ChatImportPreviewView | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'' | 'pick' | 'paste' | 'start'>('');

  useEffect(() => {
    let alive = true;
    void bridge
      .request('characters.list', {})
      .then(({ characters }) => {
        if (!alive) return;
        const rows = characters.map((c) => ({ id: c.id, name: c.nickname || c.name }));
        setPeople(rows);
        setCharId((prev) => (rows.some((row) => row.id === prev) ? prev : (rows[0]?.id ?? '')));
      })
      .catch((cause: unknown) => {
        if (!alive) return;
        setError(`角色名册读不出来：${cause instanceof Error ? cause.message : '宿主没有说明原因'}`);
      });
    return () => {
      alive = false;
    };
  }, [bridge]);

  const parse = async (pick: boolean) => {
    if (busy) return;
    if (!charId) {
      setError('先选一个角色：这批记录要挂在这一局的 TA 身上。');
      return;
    }
    if (!pick && pasted.trim().length === 0) {
      setError('先粘贴一段聊天记录，再点解析。');
      return;
    }
    setBusy(pick ? 'pick' : 'paste');
    setError('');
    setStatus('');
    try {
      const result = await bridge.request('chatimport.preview', {
        charId,
        ...(pick ? { pick: true } : { text: pasted }),
      });
      if (result.cancelled) {
        setStatus(result.message || '这次没有选中文件。');
        return;
      }
      setPreview(result);
      setStatus(result.message);
    } catch (cause) {
      setPreview(null);
      setError(cause instanceof Error ? cause.message : '这批记录没有读出来，宿主没有说明原因。');
    } finally {
      setBusy('');
    }
  };

  const startRun = async () => {
    if (busy || !charId) return;
    setBusy('start');
    setError('');
    try {
      const created = await bridge.request('save.new', { characterId: charId, label: '带回来的以前', importChat: true });
      setStatus(created.importText || created.label);
      navigate('/main');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '这一局没有开起来，宿主没有说明原因。');
    } finally {
      setBusy('');
    }
  };

  const digest = preview?.digest ?? null;

  return (
    <PageShell>
      <PageHeader
        title="导入聊天记录"
        onBack={back}
        right={<span className="cap">{people.find((p) => p.id === charId)?.name ?? '还没选角色'}</span>}
      />

      <div className="screen" style={{ maxWidth: 880 }}>
        <Stack gap={4}>
          <Lead
            eyebrow="01 · PAST"
            title="把你们的以前带进来"
            sub="可一次选多个文件，也可以直接粘一大段。格式靠内容认，不靠扩展名：微信/QQ 导出的 txt/mht、通用 txt、md、json、csv 都行。"
          />

          <Card>
            <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 'var(--w-space-2)' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <Select
                  label="这批记录属于谁"
                  value={charId}
                  options={people.map((p) => ({ value: p.id, label: p.name }))}
                  onChange={(id) => {
                    setCharId(id);
                    setPreview(null);
                    setStatus('');
                  }}
                />
              </div>
              <TextBtn onClick={() => void parse(true)} disabled={busy !== '' || people.length === 0}>
                {busy === 'pick' ? '正在读文件…' : '选择文件…'}
              </TextBtn>
            </div>
            <p style={{ margin: '6px 0 0', fontSize: 'var(--w-size-caption)', color: 'var(--w-ink-muted)' }}>
              .txt / .mht / .md / .json / .csv，可多选；读不出的文件会单独说原因，不影响别的文件。
            </p>
          </Card>

          <Card>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--w-space-2)' }}>
              <Stack gap={1}>
                <span style={{ fontSize: 'var(--w-size-subhead)', color: 'var(--w-ink-display)' }}>或者直接粘贴</span>
                <span className="cap">一整段聊天记录贴进来就行，几十万字也能读。</span>
              </Stack>
              <span className="cap">{pasted.trim() ? `${pasted.trim().length} 字` : ''}</span>
            </div>
            <Field
              multiline
              label="粘贴的聊天记录"
              value={pasted}
              onChange={setPasted}
              placeholder={'2024-05-01 20:14:00 晚晚\n今天下雨了，你带伞了吗'}
            />
            <Actions>
              <SignalButton onClick={() => void parse(false)}>
                {busy === 'paste' ? '正在解析…' : '解析粘贴的内容'}
              </SignalButton>
              <TextBtn
                onClick={() => {
                  setPasted('');
                  setStatus('');
                  setPreview(null);
                }}
              >
                清空
              </TextBtn>
            </Actions>
          </Card>

          {error ? <Note warn>{error}</Note> : null}
          {!error && status ? <Note>{status}</Note> : null}

          {preview ? (
            <>
              <Lead eyebrow="02 · READ" title="读出来的样子" />
              <Card title={preview.source} note={preview.message}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-2)' }}>
                  {preview.sources.map((row) => (
                    <div key={row.name} style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                      <span style={{ fontSize: 'var(--w-size-small)', color: 'var(--w-ink-body)' }}>{row.name}</span>
                      <span className="cap">
                        {row.error
                          ? `读不出来：${row.error}`
                          : `${row.format || '未知格式'} · ${row.messages} 句${row.skipped > 0 ? ` · 跳过 ${row.skipped}` : ''}${row.note ? ` · ${row.note}` : ''}`}
                      </span>
                    </div>
                  ))}
                </div>

                {digest ? (
                  <p style={{ margin: '10px 0 0', fontSize: 'var(--w-size-small)', color: 'var(--w-ink-body)', lineHeight: 1.6 }}>
                    {`回合 ${digest.messages}（你 ${digest.userMessages} / TA ${digest.characterMessages}${digest.otherMessages > 0 ? ` / 其他 ${digest.otherMessages}` : ''}）· 跨度 ${digest.spanDays} 天 · 开局好感 ${digest.affection}/1000、信任 ${digest.trust}/1000`}
                  </p>
                ) : null}

                {digest && digest.speakers.length > 0 ? (
                  <p style={{ margin: '4px 0 0', fontSize: 'var(--w-size-caption)', color: 'var(--w-ink-muted)' }}>
                    {`发言者：${digest.speakers.map((s) => `${s.name} ${s.messages} 句`).join('、')}`}
                  </p>
                ) : null}

                {preview.warnings.length > 0 ? (
                  <div style={{ margin: '8px 0 0', display: 'flex', flexDirection: 'column', gap: 2 }}>
                    {preview.warnings.map((line) => (
                      <span key={line} style={{ fontSize: 'var(--w-size-caption)', color: 'var(--w-signal)' }}>
                        {line}
                      </span>
                    ))}
                  </div>
                ) : null}
              </Card>
            </>
          ) : null}
        </Stack>
      </div>

      {preview ? (
        <FootBar>
          <span className="cap">{status}</span>
          <SignalButton onClick={() => void startRun()}>
            {busy === 'start' ? '正在写进新档…' : '带回这一局'}
          </SignalButton>
        </FootBar>
      ) : null}
    </PageShell>
  );
}
