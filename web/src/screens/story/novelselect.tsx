import { useEffect, useState } from 'react';
import { Card, Empty, PageHeader, Row, Sep, TextBtn } from '../../components/kit';
import { GlassButton } from '../../components/GlassButton';
import { PageShell } from '../../components/PageShell';
import type { ScreenProps } from '../types';
import { Stack } from './parts';

/** novels.list 的一行。 */
type NovelRow = {
  id: string;
  title: string;
  summary: string;
  characters: string[];
  branches: number;
  importedAt: string;
};

/** 导入时间只要月日，与源码的 `{0:MM/dd}` 同档。 */
function monthDayOf(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(at.getMonth() + 1)}/${pad(at.getDate())}`;
}

/** 摘要一行两行封顶：源码是 MaxLines=2 + TailTruncation。 */
function summaryOf(summary: string): string {
  const text = summary.trim().replace(/\n/g, ' ');
  return text.length <= 90 ? text : `${text.slice(0, 90)}…`;
}

/**
 * 平行宇宙：NovelSelectPage.xaml。
 * 一部小说一行，列表读 novels.list；进入世界带走它的 id。
 */
export function NovelSelect({ bridge, navigate, back }: ScreenProps) {
  const [novels, setNovels] = useState<NovelRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState(0);

  useEffect(() => {
    let alive = true;
    bridge
      .request('novels.list', {})
      .then((result) => {
        if (!alive) return;
        setNovels(
          result.novels.map((novel) => ({
            id: novel.id,
            title: novel.title,
            summary: novel.summary,
            characters: novel.characters,
            branches: novel.branches,
            importedAt: novel.importedAt,
          })),
        );
        setLoaded(true);
      })
      .catch((cause: unknown) => {
        if (!alive) return;
        setStatus(cause instanceof Error ? cause.message : '平行宇宙读不出来。');
        setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [bridge, ticket]);

  // 导入会真的花几十秒：读文件、分段、让模型摘人物与事件，所以按长超时发这条请求。
  const importNovel = async () => {
    if (busy) return;
    setBusy(true);
    setStatus('正在读这本书：分段摘人物与事件，可能要几十秒…');
    try {
      const result = await bridge.request('novels.import', {}, 300000);
      setStatus(result.canceled ? '没有选文件，什么也没导入。' : result.message);
      if (!result.canceled) setTicket((n) => n + 1);
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : '这本书没有导入。');
    } finally {
      setBusy(false);
    }
  };

  const removeNovel = async (novel: NovelRow) => {
    if (!window.confirm(`删掉「${novel.title}」这个世界？书本身没动，删的是从它生出来的世界。`)) return;
    try {
      await bridge.request('novels.delete', { id: novel.id });
      setStatus(`删掉了「${novel.title}」。`);
      setTicket((n) => n + 1);
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : '这一份没有删掉。');
    }
  };

  return (
    <PageShell>
      <PageHeader title="平行宇宙" onBack={back} />

      <div className="screen" style={{ minHeight: 'clamp(200px, 44vh, 420px)' }}>
        <Card>
          {novels.map((novel) => {
            const summary = summaryOf(novel.summary);
            return (
              <div key={novel.id}>
                <Row
                  title={
                    <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--w-space-3)' }}>
                      <span>{novel.title}</span>
                      <span className="cap">{monthDayOf(novel.importedAt)}</span>
                    </span>
                  }
                  desc={
                    <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      {summary ? <span>{summary}</span> : null}
                      <span className="cap">
                        {novel.characters.length > 0 ? `角色：${novel.characters.join('、')}` : '角色：—'}
                      </span>
                      <span className="cap">{`分支：${novel.branches}`}</span>
                    </span>
                  }
                  right={
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 'var(--w-space-2)' }}>
                      <GlassButton size="sm" onClick={() => navigate(`/novelworld?id=${encodeURIComponent(novel.id)}`)}>
                        进入世界
                      </GlassButton>
                      <TextBtn onClick={() => void removeNovel(novel)}>删除</TextBtn>
                    </div>
                  }
                />
                <Sep />
              </div>
            );
          })}
          {loaded && novels.length === 0 ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 'clamp(140px, 28vh, 260px)' }}>
              <Empty
                title="还没有平行宇宙"
                reason="导入一本小说，就有一个可以走进去的世界。"
                hint="选一个 .txt / .md：模型会逐段摘出人物、关键事件与分支。"
              />
            </div>
          ) : null}
        </Card>

        <Stack>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr' }}>
            <GlassButton size="lg" onClick={() => void importNovel()}>
              {busy ? '正在读这本书…' : '导入小说，创建新世界'}
            </GlassButton>
          </div>
          {status ? <span className="cap">{status}</span> : null}
        </Stack>
      </div>
    </PageShell>
  );
}
