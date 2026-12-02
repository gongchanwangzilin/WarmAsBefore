using System.Text.Json;
using WarmAsBefore.Models;

namespace WarmAsBefore.Services;

/// <summary>平行宇宙：小说导入后生成的世界。持久化到 novels 列表。</summary>
public sealed class NovelLibrary
{
    private readonly StorageProvider _store;
    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
    private List<NovelEntry> _cache = new();
    private bool _loaded;

    public NovelLibrary(StorageProvider store) => _store = store;

    public async Task<List<NovelEntry>> ListAsync()
    {
        await EnsureLoaded();
        return _cache.OrderByDescending(n => n.ImportedAt).ToList();
    }

    public async Task<NovelEntry?> GetAsync(string id)
    {
        await EnsureLoaded();
        return _cache.FirstOrDefault(n => n.Id == id);
    }

    public async Task<NovelEntry> AddAsync(ScenarioResult result, string? sourcePath = null)
    {
        await EnsureLoaded();
        var entry = new NovelEntry
        {
            Id = Guid.NewGuid().ToString("N")[..10],
            Title = string.IsNullOrWhiteSpace(result.Title) ? "未命名世界" : result.Title.Trim(),
            Summary = result.Summary,
            Characters = result.Characters,
            Branches = result.Branches,
            KeyEvents = result.KeyEvents,
            Completeness = result.Completeness
        };
        // 原文留在盘上：提取某人设定要按句子扫原文，只靠摘要与分支抽不出「他/她」的说话方式。
        // 复制一份而不是记原路径 —— 用户随时会挪走那本 .txt。
        if (!string.IsNullOrWhiteSpace(sourcePath) && File.Exists(sourcePath))
        {
            try
            {
                var rel = Path.Combine("novels", entry.Id + ".txt");
                var abs = Path.Combine(_store.Root, rel);
                Directory.CreateDirectory(Path.GetDirectoryName(abs)!);
                await using (var src = File.OpenRead(sourcePath))
                await using (var dst = File.Create(abs))
                    await src.CopyToAsync(dst);
                entry = entry with { SourceFile = rel.Replace(Path.DirectorySeparatorChar, '/') };
            }
            catch (Exception ex)
            {
                App.WriteLog("NovelLibrary.Source -> " + ex.Message);
            }
        }

        _cache.Add(entry);
        await Save();
        return entry;
    }

    /// <summary>读回这本书的原文；没存过（旧版本导入的）就回 null，调用方要如实说明。</summary>
    public async Task<string?> ReadSourceAsync(string id)
    {
        await EnsureLoaded();
        var entry = _cache.FirstOrDefault(n => n.Id == id);
        if (entry is null || string.IsNullOrWhiteSpace(entry.SourceFile)) return null;
        try
        {
            var abs = Path.Combine(_store.Root, entry.SourceFile.Replace('/', Path.DirectorySeparatorChar));
            if (!File.Exists(abs)) return null;
            return await File.ReadAllTextAsync(abs);
        }
        catch (Exception ex)
        {
            App.WriteLog("NovelLibrary.ReadSource -> " + ex.Message);
            return null;
        }
    }

    public async Task<bool> DeleteAsync(string id)
    {
        await EnsureLoaded();
        var removed = _cache.RemoveAll(n => n.Id == id) > 0;
        if (removed) await Save();
        return removed;
    }

    private async Task EnsureLoaded()
    {
        if (_loaded) return;
        _loaded = true;
        try
        {
            var saved = await _store.Load<List<NovelEntry>>("novels");
            if (saved is not null) _cache = saved;
        }
        catch (Exception ex)
        {
            App.WriteLog("NovelLibrary.Load -> " + ex);
        }
    }

    private Task Save() => _store.Save("novels", _cache);
}

public sealed record NovelEntry
{
    public string Id { get; init; } = "";
    public string Title { get; init; } = "";
    public string Summary { get; init; } = "";
    public List<string> Characters { get; init; } = new();
    public List<PlotBranch> Branches { get; init; } = new();
    public DateTime ImportedAt { get; init; } = DateTime.Now;

    /// <summary>关键事件时间线（与 ScenarioResult 对应）。旧存档没有此字段，反序列化后为空列表。</summary>
    public List<string> KeyEvents { get; init; } = new();

    /// <summary>剧情完整性报告。旧存档为 null。</summary>
    public PlotCompleteness? Completeness { get; init; }

    /// <summary>原文副本（相对存储根的路径，如 novels/ab12cd.txt）。旧导入为 null。</summary>
    public string? SourceFile { get; init; }
}
