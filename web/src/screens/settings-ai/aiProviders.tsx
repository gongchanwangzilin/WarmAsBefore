import { useEffect, useState } from 'react';
import { GlassButton } from '../../components/GlassButton';
import { GlassSwitch } from '../../components/GlassSwitch';
import { PageShell } from '../../components/PageShell';
import { Card, Empty, Field, PageHeader } from '../../components/kit';
import type { ScreenProps } from '../types';

/**
 * AI 厂商管理：Views/Settings/AiProvidersPage.xaml（111 行）+ 同名 code-behind。
 * 一家厂商 = 一个端点 + 一组密钥 + 多款模型；顺序即优先级，失灵自动换下一家。
 * 列表来自 ai.providers（WebBridge.AiProviders）：只读已经存下的厂商与模型，不含密钥本身。
 * 新增 / 启停 / 删除分别走 ai.provider.add|toggle|remove —— 写的是 UserSettings.AiProviders，
 * 下一次模型调用按新表轮换；密钥只在宿主里存，前端永远只看到枚数。
 */

type ProviderModel = {
  model: string;
  label: string;
  enabled: boolean;
  vision: boolean;
  tools: boolean;
  json: boolean;
  contextWindow: number;
};

type Provider = {
  id: string;
  name: string;
  endpoint: string;
  enabled: boolean;
  timeoutSeconds: number;
  keyCount: number;
  models: ProviderModel[];
};

const CAPTION = { fontSize: 'var(--w-size-caption)', color: 'var(--w-ink-muted)' } as const;

const titleOf = (provider: Provider) => (provider.name.trim() ? provider.name : '（未命名厂商）');

/** AiProviderRow.Summary：启用几款 / 共几款 · 几枚密钥 · 超时。 */
const summaryOf = (provider: Provider) => {
  const on = provider.models.filter((model) => model.enabled).length;
  const timeout = provider.timeoutSeconds > 0 ? ` · 超时 ${provider.timeoutSeconds}s` : '';
  return `${on}/${provider.models.length} 款模型 · ${provider.keyCount} 枚密钥${timeout}`;
};

/** AiProviderRow.ModelsHint：这家挂了哪些模型、谁被停用。 */
const modelsHintOf = (provider: Provider) =>
  provider.models.length === 0
    ? '还没有模型：到「模型管理」里加一款。'
    : '模型：' +
      provider.models
        .map((model) => (model.label.trim() ? model.label : model.model) + (model.enabled ? '' : '（停用）'))
        .join('、');

export function AiProviders({ bridge, navigate, back }: ScreenProps) {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [newName, setNewName] = useState('');
  const [newModel, setNewModel] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newKeys, setNewKeys] = useState('');
  const [newTimeout, setNewTimeout] = useState('');
  const [status, setStatus] = useState('');
  const [loadError, setLoadError] = useState('');
  const [ticket, setTicket] = useState(0);

  useEffect(() => {
    let dropped = false;
    setLoadError('');
    bridge
      .request('ai.providers', {})
      .then(({ providers: rows }) => {
        if (!dropped) setProviders(rows);
      })
      .catch((cause: unknown) => {
        // 读失败不是「一家厂商都没接」：分开说，并给一次重试。
        if (dropped) return;
        setProviders([]);
        setLoadError(cause instanceof Error ? cause.message : '厂商表没有应答。');
      });
    return () => {
      dropped = true;
    };
  }, [bridge, ticket]);

  const [busy, setBusy] = useState('');

  // 三个写动作回的原话都照登：成功说清写了什么，失败是宿主自己那句。
  const addProvider = async () => {
    if (busy) return;
    if (newUrl.trim().length === 0) {
      setStatus('先填端点地址（OpenAI 兼容），再点「添加厂商」。');
      return;
    }
    if (newKeys.trim().length === 0) {
      setStatus('再填至少一枚密钥：没有密钥这条端点调不通。');
      return;
    }
    setBusy('add');
    setStatus('');
    try {
      const timeout = Number(newTimeout);
      const result = await bridge.request('ai.provider.add', {
        name: newName.trim(),
        url: newUrl.trim(),
        keys: newKeys,
        model: newModel.trim(),
        ...(Number.isFinite(timeout) && timeout > 0 ? { timeoutSeconds: Math.round(timeout) } : {}),
      });
      setStatus(result.message);
      setNewName('');
      setNewModel('');
      setNewUrl('');
      setNewKeys('');
      setNewTimeout('');
      setTicket((n) => n + 1);
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : '这一家没有接上，宿主没有说明原因。');
    } finally {
      setBusy('');
    }
  };

  const toggleProvider = async (provider: Provider, enabled: boolean) => {
    if (busy) return;
    setBusy(provider.id);
    setStatus('');
    try {
      const result = await bridge.request('ai.provider.toggle', { id: provider.id, enabled });
      setStatus(result.message);
      setTicket((n) => n + 1);
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : '这一家没改成功，宿主没有说明原因。');
    } finally {
      setBusy('');
    }
  };

  const removeProvider = async (provider: Provider) => {
    if (busy) return;
    const warn = `删掉「${titleOf(provider)}」？它下面的 ${provider.models.length} 款模型与 ${provider.keyCount} 枚密钥会一起消失，不可恢复。`;
    if (!window.confirm(warn)) return;
    setBusy(provider.id);
    setStatus('');
    try {
      const result = await bridge.request('ai.provider.remove', { id: provider.id });
      setStatus(result.message);
      setTicket((n) => n + 1);
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : '这一家没删掉，宿主没有说明原因。');
    } finally {
      setBusy('');
    }
  };

  return (
    <PageShell>
      <PageHeader
        title="AI 厂商管理"
        subtitle="一家厂商 = 一个端点 + 一组密钥 + 多款模型；顺序即优先级，失灵自动换下一家。"
        onBack={back}
        backText="←"
        right={
          <GlassButton size="sm" onClick={() => navigate('/aiModels')}>
            模型管理 →
          </GlassButton>
        }
      />

      <div className="screen">
        {providers.map((provider, index) => (
          <Card key={`${provider.endpoint}-${index}`}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 'var(--w-space-3)' }}>
              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <span
                  style={{
                    fontSize: 'var(--w-size-body)',
                    fontWeight: 700,
                    color: 'var(--w-ink-display)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {titleOf(provider)}
                </span>
                <span
                  style={{ ...CAPTION, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {provider.endpoint}
                </span>
                <span style={CAPTION}>{summaryOf(provider)}</span>
              </div>
              <GlassSwitch
                label={`${titleOf(provider)} 启用`}
                checked={provider.enabled}
                onChange={(enabled) => void toggleProvider(provider, enabled)}
              />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--w-space-2)', marginTop: 'var(--w-space-2)' }}>
              <p style={{ margin: 0, ...CAPTION }}>{modelsHintOf(provider)}</p>
              <GlassButton size="sm" onClick={() => void removeProvider(provider)}>
                删除
              </GlassButton>
            </div>
          </Card>
        ))}

        {loadError ? (
          <Card title="厂商表读不出来" note={loadError}>
            <GlassButton size="sm" onClick={() => setTicket((n) => n + 1)}>
              重试
            </GlassButton>
          </Card>
        ) : providers.length === 0 ? (
          <Empty
            title="还没有厂商"
            reason="一家都还没接：下面填端点与密钥就能接上第一家。"
            hint="密钥只在宿主里存，这一页只显示枚数。"
          />
        ) : null}

        <Card title="新增厂商">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--w-space-3)' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--w-space-3)' }}>
              <Field value={newName} onChange={setNewName} placeholder="厂商名（如：硅基流动）" label="厂商名" />
              <Field
                value={newModel}
                onChange={setNewModel}
                placeholder="首款模型（如：deepseek-chat）"
                label="首款模型"
              />
            </div>
            <Field
              value={newUrl}
              onChange={setNewUrl}
              placeholder="端点（https://…/v1/chat/completions）"
              label="端点"
            />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 'var(--w-space-3)' }}>
              <Field
                value={newKeys}
                onChange={setNewKeys}
                placeholder="密钥（一行一枚，可多枚轮流用）"
                label="密钥"
              />
              <Field value={newTimeout} onChange={setNewTimeout} placeholder="超时秒" type="number" label="超时秒" />
            </div>
            <div>
              <GlassButton size="md" onClick={addProvider}>
                ＋ 添加厂商
              </GlassButton>
            </div>
          </div>
        </Card>

        {status ? <p style={{ margin: 0, ...CAPTION }}>{status}</p> : null}
      </div>
    </PageShell>
  );
}
