import { useCallback, useEffect, useState } from 'react';
import type { ShowcaseStepRow } from '../../bridge/protocol';
import { Glass } from '../../components/Glass';
import { GlassButton } from '../../components/GlassButton';
import type { ScreenProps } from '../types';

/**
 * 播放展示案：ShowcasePlayPage.xaml。
 * 从 ?id= 读一整案（showcase.get），按步骤逐句演：角色句在左、用户句在右，
 * 也可以是「点一下演下一句」——手上不想等的时候就点。
 */
const STEP_MS = 2400;

export function ShowcasePlay({ bridge, query, back, navigate }: ScreenProps) {
  const id = query.get('id') ?? '';
  const [name, setName] = useState('');
  const [steps, setSteps] = useState<ShowcaseStepRow[]>([]);
  const [shown, setShown] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    if (!id) {
      setError('没有指定要演哪一案。');
      return;
    }
    void bridge
      .request('showcase.get', { id })
      .then((script) => {
        if (!alive) return;
        setName(script.name);
        setSteps(script.steps.filter((step) => step.type === 'dialogue' && step.text.trim().length > 0));
        setShown(0);
      })
      .catch((cause) => {
        if (!alive) return;
        setError(cause instanceof Error ? cause.message : '这一案读不出来。');
      });
    return () => {
      alive = false;
    };
  }, [bridge, id]);

  const next = useCallback(() => {
    setShown((n) => (n < steps.length ? n + 1 : n));
  }, [steps.length]);

  useEffect(() => {
    if (steps.length === 0 || shown >= steps.length) return;
    const timer = window.setTimeout(next, STEP_MS);
    return () => window.clearTimeout(timer);
  }, [shown, steps.length, next]);

  const finished = steps.length > 0 && shown >= steps.length;
  const current = steps[shown - 1] ?? null;

  return (
    <div
      style={{ position: 'relative', height: '100%', overflow: 'hidden', background: 'var(--w-bg)' }}
      onClick={() => {
        if (!finished) next();
      }}
    >
      <Glass
        as="div"
        tone="card"
        radius={12}
        style={{ position: 'absolute', top: 'var(--w-pad-card)', left: 'var(--w-pad-card)', right: 'var(--w-pad-card)', zIndex: 2 }}
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr auto', alignItems: 'center', gap: 'var(--w-space-4)' }}>
          <div onClick={(event) => event.stopPropagation()}>
            <GlassButton size="sm" onClick={back}>
              ◀ 退出
            </GlassButton>
          </div>
          <span style={{ textAlign: 'center', fontSize: 'var(--w-size-small)', color: 'var(--w-ink-body)' }}>
            {steps.length > 0 ? `${Math.min(shown, steps.length)}/${steps.length}` : ''}
          </span>
          <span
            className="cap"
            title={name}
            style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {name}
          </span>
        </div>
      </Glass>

      <div
        style={{
          position: 'absolute',
          inset: '72px 0 0 0',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'flex-end',
          padding: '0 var(--w-pad-page) 96px',
          gap: 'var(--w-space-2)',
          overflow: 'hidden',
        }}
      >
        {error ? (
          <p className="cap cap--warn">
            {error}
            {' '}
            <button
              type="button"
              className="m-btn m-btn--sm"
              onClick={(event) => {
                event.stopPropagation();
                navigate('/showcase-list');
              }}
            >
              去展示案列表挑一案
            </button>
          </p>
        ) : null}

        {steps.slice(0, shown).map((step, index) => (
          <div
            key={index}
            style={{
              alignSelf: step.speaker === 'user' ? 'flex-end' : 'flex-start',
              maxWidth: 'min(560px, 78%)',
              padding: '10px 14px',
              border: '1px solid var(--w-hairline)',
              background: 'var(--w-surface-tint)',
              fontSize: 'var(--w-size-body)',
              color: 'var(--w-ink-body)',
              lineHeight: 'var(--w-lh-body)',
            }}
          >
            <span
              style={{
                display: 'block',
                marginBottom: 2,
                fontSize: 'var(--w-size-caption)',
                color: 'var(--w-ink-muted)',
              }}
            >
              {step.speaker === 'user' ? '你' : 'TA'}
            </span>
            {step.text}
          </div>
        ))}

        {steps.length === 0 && !error ? <p className="cap">这一案还没有对白步骤。</p> : null}
      </div>

      {finished ? (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 'var(--w-space-3)',
            background: 'color-mix(in oklab, var(--w-ink-display) 28%, transparent)',
            zIndex: 3,
          }}
          onClick={(event) => event.stopPropagation()}
        >
          <span style={{ fontSize: 'var(--w-size-subhead)', color: 'var(--w-ink-display)' }}>演完了</span>
          <div style={{ display: 'flex', gap: 'var(--w-space-2)' }}>
            <GlassButton size="md" onClick={() => setShown(0)}>
              再看一遍
            </GlassButton>
            <GlassButton size="md" onClick={back}>
              退出
            </GlassButton>
          </div>
        </div>
      ) : current ? (
        <span
          className="cap"
          style={{ position: 'absolute', right: 'var(--w-pad-page)', bottom: 40, zIndex: 2 }}
        >
          点一下演下一句
        </span>
      ) : null}
    </div>
  );
}
