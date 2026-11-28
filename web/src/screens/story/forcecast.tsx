import { useEffect, useState } from 'react';
import { GlassButton } from '../../components/GlassButton';
import { Empty, PageHeader, Row, Select, Sep } from '../../components/kit';
import { PageShell } from '../../components/PageShell';
import type { ScreenProps } from '../types';
import { Actions, FootBar, Note } from './parts';

/**
 * 点名 · 进入剧情：ForceCastPage.xaml。
 * 名册读 characters.list；勾选的人点「确定点名」后走 characters.forceCast——
 * 宿主给每个人定初始位置、加进微信好友，第一位作为主角进 /newrun?character=…。
 */
export function Forcecast({ bridge, navigate, back }: ScreenProps) {
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [scenes, setScenes] = useState<{ id: string; name: string }[]>([]);
  const [sceneId, setSceneId] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let alive = true;
    void bridge
      .request('characters.list', {})
      .then(({ characters }) => {
        if (!alive) return;
        setPeople(characters.map((row) => ({ id: row.id, name: row.nickname || row.name })));
      })
      .catch((cause: unknown) => {
        if (!alive) return;
        setLoadError(cause instanceof Error ? cause.message : '角色库没有应答。');
      })
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [bridge]);

  useEffect(() => {
    let alive = true;
    void bridge
      .request('map.state', {})
      .then((state) => {
        if (!alive) return;
        const rows = state.locations.flatMap((place) => place.scenes.map((scene) => ({ id: scene.id, name: `${place.name} · ${scene.name}` })));
        setScenes(rows);
        setSceneId((prev) => (rows.some((row) => row.id === prev) ? prev : (rows[0]?.id ?? '')));
      })
      .catch((cause: unknown) => {
        if (!alive) return;
        setLoadError(`地图读不出来，初始位置只能先用地图起点：${cause instanceof Error ? cause.message : '宿主没有说明原因'}`);
      });
    return () => {
      alive = false;
    };
  }, [bridge]);

  const toggle = (id: string) => {
    setPicked((list) => (list.includes(id) ? list.filter((row) => row !== id) : [...list, id]));
  };

  const confirm = async () => {
    if (busy) return;
    if (picked.length === 0) {
      setStatus('还没有勾选任何角色。');
      return;
    }
    setBusy(true);
    setStatus('');
    try {
      const result = await bridge.request('characters.forceCast', { ids: picked, ...(sceneId ? { sceneId } : {}) });
      setStatus(result.message);
      navigate(`/newrun?character=${encodeURIComponent(result.firstId)}`);
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : '点名失败，宿主没有说明原因。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageShell>
      <PageHeader
        title="点名 · 进入剧情"
        onBack={back}
        right={<span className="cap">{people.length > 0 ? `${picked.length}/${people.length} 已勾选` : '角色库还是空的'}</span>}
      />

      <div className="screen" style={{ minHeight: 'clamp(200px, 44vh, 420px)' }}>
        {loadError ? (
          <Empty title="角色库读不出来" reason={loadError} hint="确认后台还在跑，再重新进这一页。" />
        ) : !loaded ? null : people.length === 0 ? (
          <>
            <Empty title="角色库还是空的" reason="先创建几个角色，再来点名吧" />
            <span style={{ alignSelf: 'center' }}>
              <GlassButton size="sm" onClick={() => navigate('/newcharacter')}>
                ＋ 新建角色
              </GlassButton>
            </span>
          </>
        ) : (
          <>
            {scenes.length > 0 ? (
              <div style={{ maxWidth: 320 }}>
                <Select
                  label="初始位置"
                  value={sceneId}
                  options={scenes.map((scene) => ({ value: scene.id, label: scene.name }))}
                  onChange={setSceneId}
                />
              </div>
            ) : null}
            {people.map((person) => (
              <div key={person.id}>
                <Row
                  title={person.name}
                  desc={picked.includes(person.id) ? '会进这一局：位置落盘，也加进微信好友' : '勾上就点名'}
                  right={
                    <GlassButton size="sm" onClick={() => toggle(person.id)}>
                      {picked.includes(person.id) ? '取消勾选' : '点名'}
                    </GlassButton>
                  }
                />
                <Sep />
              </div>
            ))}
            <Note>
              点名之后：勾到的每个人都会按上面那个位置落盘，并加进微信好友；第一位直接进这一局。
            </Note>
          </>
        )}
      </div>

      <FootBar>
        <div style={{ width: '100%' }}>
          <Actions>
            <GlassButton size="md" onClick={() => void confirm()}>
              {busy ? '正在点名…' : '确定点名 · 进入剧情'}
            </GlassButton>
            {status ? <span className="cap">{status}</span> : null}
          </Actions>
        </div>
      </FootBar>
    </PageShell>
  );
}
