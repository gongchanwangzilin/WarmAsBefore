import { useEffect, useState } from 'react';
import type { ShowcaseStepRow } from '../../bridge/protocol';
import { Card, Field, PageHeader, Row, Sep, TextBtn } from '../../components/kit';
import { GlassButton } from '../../components/GlassButton';
import { PageShell } from '../../components/PageShell';
import type { ScreenProps } from '../types';
import { Actions, Note, SectionTitle, Stack } from './parts';

/**
 * 编辑展示案：ShowcaseEditPage.xaml。
 * 名称与对白步骤都是真的：保存走 showcase.save（整段替换步骤），写不进盘就如实失败。
 * CG / 立绘 / 临时素材要先有素材管线，这里保持禁用并说明。
 */
export function ShowcaseEdit({ bridge, query, back }: ScreenProps) {
  const id = query.get('id') ?? '';
  const [name, setName] = useState('');
  const [characterName, setCharacterName] = useState('');
  const [steps, setSteps] = useState<ShowcaseStepRow[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'absent' | 'error'>('loading');
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    if (!id) {
      setState('absent');
      return;
    }
    void bridge
      .request('showcase.get', { id })
      .then((script) => {
        if (!alive) return;
        setName(script.name);
        setCharacterName(script.characterName);
        setSteps(script.steps);
        setState('ready');
      })
      .catch((cause) => {
        if (!alive) return;
        setStatus(cause instanceof Error ? cause.message : '这一案读不出来。');
        setState('error');
      });
    return () => {
      alive = false;
    };
  }, [bridge, id]);

  const patchStep = (index: number, patch: Partial<ShowcaseStepRow>) =>
    setSteps((prev) => prev.map((step, i) => (i === index ? { ...step, ...patch } : step)));

  const save = async () => {
    if (saving || state !== 'ready') return;
    setSaving(true);
    setStatus('');
    try {
      const script = await bridge.request('showcase.save', {
        id,
        name: name.trim() || '未命名的展示案',
        steps: steps
          .filter((step) => step.text.trim().length > 0)
          .map((step) => ({ speaker: step.speaker, text: step.text.trim() })),
      });
      setName(script.name);
      setSteps(script.steps);
      setStatus('已保存');
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : '这一次没有存进去。');
    } finally {
      setSaving(false);
    }
  };

  return (
    <PageShell>
      <PageHeader
        title="编辑展示案"
        onBack={back}
        right={
          <TextBtn onClick={() => void save()} disabled={state !== 'ready' || saving}>
            保存
          </TextBtn>
        }
      />

      <div className="screen" style={{ maxWidth: 760 }}>
        <Stack gap={3}>
          {state === 'loading' ? <Note>正在读这一案…</Note> : null}
          {state === 'absent' ? <Note warn>没有指定是哪一案：从展示案列表点「编辑」进来。</Note> : null}
          {state === 'error' ? <Note warn>{status}</Note> : null}

          {state === 'ready' ? (
            <>
              <SectionTitle>基本信息</SectionTitle>
              <Card>
                <Row
                  title="名称"
                  right={
                    <div style={{ width: 'min(280px, 52vw)' }}>
                      <Field label="名称" value={name} onChange={setName} />
                    </div>
                  }
                />
                <Sep />
                <Row title="主角" desc={characterName.trim() ? characterName : '（未选择）'} />
              </Card>

              <SectionTitle>步骤列表</SectionTitle>
              <Card>
                <Stack gap={2}>
                  {steps.length === 0 ? (
                    <Note>还没有步骤。下面「添加对话」加一句，写好人说的话就可以保存。</Note>
                  ) : (
                    steps.map((step, index) => (
                      <div key={index} style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 0' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <Actions>
                            <TextBtn
                              onClick={() => patchStep(index, { speaker: step.speaker === 'user' ? 'character' : 'user' })}
                            >
                              {step.speaker === 'user' ? '你' : 'TA'}
                            </TextBtn>
                            <span className="cap">第 {index + 1} 步</span>
                          </Actions>
                          <TextBtn
                            tone="signal"
                            onClick={() => setSteps((prev) => prev.filter((_, i) => i !== index))}
                          >
                            删掉
                          </TextBtn>
                        </div>
                        <Field
                          value={step.text}
                          onChange={(text) => patchStep(index, { text })}
                          multiline
                          placeholder="这一句说什么"
                        />
                      </div>
                    ))
                  )}
                </Stack>
              </Card>

              <SectionTitle>添加步骤</SectionTitle>
              <Card>
                <Actions>
                  <TextBtn
                    onClick={() =>
                      setSteps((prev) => [...prev, { type: 'dialogue', speaker: 'character', text: '', cgPath: '' }])
                    }
                  >
                    添加对话
                  </TextBtn>
                </Actions>
                <Sep />
                <Note warn>插入 CG、立绘与导入临时素材要等素材管线接上；对话以外的步骤先不写。</Note>
              </Card>

              {status ? <Note warn={status !== '已保存'}>{status}</Note> : null}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr' }}>
                <GlassButton size="md" busy={saving} onClick={() => void save()}>
                  {saving ? '保存中…' : '保存这一案'}
                </GlassButton>
              </div>
            </>
          ) : null}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr' }}>
            <GlassButton size="md" onClick={back}>返回</GlassButton>
          </div>
        </Stack>
      </div>
    </PageShell>
  );
}
