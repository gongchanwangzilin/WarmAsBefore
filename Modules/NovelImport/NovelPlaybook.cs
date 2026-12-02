using System.Text;

namespace WarmAsBefore.Modules.NovelImport;

/// <summary>一节剧本的原料（与宿主模型解耦：这一段是纯数据，自测工程只编译这个文件就能跑）。</summary>
public sealed record PlayScript(
    string Title,
    string Summary,
    IReadOnlyList<string> Characters,
    IReadOnlyList<PlayBranch> Branches,
    IReadOnlyList<string> KeyEvents);

public sealed record PlayBranch(string Description, IReadOnlyList<string> Options);

/// <summary>一节剧本：叙述 + 可走的路 + 是否到头。</summary>
public sealed record PlayNode(
    int Index,
    int Total,
    string Narration,
    List<string> Options,
    bool Ended,
    string Anchor);

/// <summary>一次回答的结果。Matched=false 表示本地没找到这条路——此时 Reply 为空，不编话。</summary>
public sealed record PlayAnswer(
    bool Matched,
    int MatchedOption,
    string How,
    string Reply,
    string Note,
    PlayNode Next);

/// <summary>从小说里抽出来的一份角色设定（本地摘录，不经模型）。</summary>
public sealed record CharacterSetting(
    string Name,
    bool FromSource,
    int Mentions,
    int SourceLength,
    List<string> Quotes,
    List<(string Name, int Count)> Relations,
    List<string> Events,
    List<string> Branches);

/// <summary>
/// 小说的本地演出手册：把导入时摘出来的分支/事件排成一节节剧本，并给玩家两种回答方式——
/// 点选项，或者自己打字。**全程不碰模型**：打字回答靠本地文本匹配，
/// 匹配不上就如实说「这一节没有这条路」，绝不编一句剧情糊过去。
///
/// 数据没有显式连线（PlotBranch 只有 Description/Options/ConditionFlag），
/// 所以推进规则写死为「这一节走完进下一节」，到最后一节就是结局。
/// </summary>
public static class NovelPlaybook
{
    /// <summary>打字回答与某个选项要像到多少才算命中：短选项放宽，长选项按比例。</summary>
    private const double MatchRatio = 0.34;

    public static PlayNode Node(PlayScript entry, int index)
    {
        var total = Math.Max(entry.Branches.Count, 1);
        var at = Math.Clamp(index, 0, total - 1);
        var branch = at < entry.Branches.Count ? entry.Branches[at] : null;

        var narration = branch?.Description?.Trim() ?? "";
        if (narration.Length == 0)
            narration = at < entry.KeyEvents.Count
                ? entry.KeyEvents[at].Trim()
                : entry.Summary.Trim();
        if (narration.Length == 0)
            narration = $"《{entry.Title}》这一节没有留下任何叙述。";

        var options = (branch?.Options ?? Array.Empty<string>())
            .Select(o => (o ?? "").Trim())
            .Where(o => o.Length > 0)
            .ToList();

        var anchor = at < entry.KeyEvents.Count ? entry.KeyEvents[at].Trim() : "";

        return new PlayNode(at, total, narration, options, at >= total - 1, anchor);
    }

    public static PlayAnswer Answer(PlayScript entry, int index, string? text, int? option)
    {
        var here = Node(entry, index);

        if (option is { } pick)
        {
            if (pick < 0 || pick >= here.Options.Count)
                return new PlayAnswer(false, -1, "option", "", $"这一节只有 {here.Options.Count} 个选项，没有第 {pick + 1} 个。", here);
            return Advance(entry, here, pick, here.Options[pick], "option");
        }

        var said = (text ?? "").Trim();
        if (said.Length == 0)
            return new PlayAnswer(false, -1, "text", "", "先说一句想做什么，再说走不走。", here);

        if (here.Options.Count == 0)
            return new PlayAnswer(true, -1, "text", here.Narration, "这一节没有分支选项：说什么都只是说给这个世界听，剧情不会因此拐弯。", here);

        var best = -1;
        var bestScore = 0.0;
        for (var i = 0; i < here.Options.Count; i++)
        {
            var score = Similarity(said, here.Options[i]);
            if (score > bestScore)
            {
                bestScore = score;
                best = i;
            }
        }

        if (best >= 0 && bestScore >= MatchRatio)
            return Advance(entry, here, best, here.Options[best], "text");

        var listed = string.Join(" / ", here.Options);
        return new PlayAnswer(
            false,
            -1,
            "text",
            "",
            $"本地匹配不上这条路（相似度 {bestScore:0.00}，要到 {MatchRatio:0.00} 才算）。这一节可走的是：{listed}。换个说法，或者直接点选项。",
            here);
    }

    private static PlayAnswer Advance(PlayScript entry, PlayNode here, int option, string picked, string how)
    {
        var next = Node(entry, here.Index + 1);
        var reply = here.Ended
            ? $"「{picked}」——到这里这本书就讲完了。"
            : next.Narration;
        var note = here.Ended
            ? "已经走到最后一节：这一步是结局，没有下一节了。"
            : $"走到了第 {next.Index + 1}/{next.Total} 节。";
        return new PlayAnswer(true, option, how, reply, note, next);
    }

    /// <summary>
    /// 本地相似度：去标点后按「二元组重合」算 —— 比包含更宽容（「我拒绝他」能对上「拒绝」），
    /// 又不会像关键词命中那样把「他」这种单字算成一条路。
    /// </summary>
    private static double Similarity(string a, string b)
    {
        var left = Bigrams(Normalize(a));
        var right = Bigrams(Normalize(b));
        if (left.Count == 0 || right.Count == 0) return 0;

        var shared = 0;
        var pool = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var gram in right) pool[gram] = pool.TryGetValue(gram, out var n) ? n + 1 : 1;
        foreach (var gram in left)
        {
            if (pool.TryGetValue(gram, out var n) && n > 0)
            {
                shared++;
                pool[gram] = n - 1;
            }
        }
        return shared / (double)Math.Max(left.Count, right.Count);
    }

    private static string Normalize(string text)
    {
        var sb = new StringBuilder(text.Length);
        foreach (var ch in text)
        {
            if (char.IsLetterOrDigit(ch)) sb.Append(char.ToLowerInvariant(ch));
        }
        return sb.ToString();
    }

    private static List<string> Bigrams(string text)
    {
        var grams = new List<string>();
        if (text.Length == 1)
        {
            grams.Add(text);
            return grams;
        }
        for (var i = 0; i + 1 < text.Length; i++) grams.Add(text.Substring(i, 2));
        return grams;
    }

    /// <summary>
    /// 角色设定：有原文就按句子扫，没有原文（旧导入）就退回分支/事件里提到他的地方，
    /// 并在结果里标明 FromSource —— 让界面能说清「这是原文摘录」还是「只有索引里那几句」。
    /// </summary>
    public static CharacterSetting Extract(PlayScript entry, string name, string? source)
    {
        var target = (name ?? "").Trim();
        if (target.Length == 0) throw new ArgumentException("要提取谁？名字是空的。", nameof(name));

        var quotes = new List<string>();
        var relations = new Dictionary<string, int>(StringComparer.Ordinal);
        var mentions = 0;
        var sourceLength = source?.Length ?? 0;

        if (!string.IsNullOrWhiteSpace(source))
        {
            foreach (var sentence in Sentences(source))
            {
                if (!sentence.Contains(target, StringComparison.Ordinal)) continue;
                mentions++;
                if (quotes.Count < 8 && sentence.Length >= 4) quotes.Add(Clip(sentence, 160));
                foreach (var other in entry.Characters)
                {
                    if (other == target || other.Length == 0) continue;
                    if (!sentence.Contains(other, StringComparison.Ordinal)) continue;
                    relations[other] = relations.TryGetValue(other, out var n) ? n + 1 : 1;
                }
            }
        }

        var events = entry.KeyEvents
            .Where(e => !string.IsNullOrWhiteSpace(e) && e.Contains(target, StringComparison.Ordinal))
            .Select(e => Clip(e.Trim(), 160))
            .Take(8)
            .ToList();

        var branches = entry.Branches
            .SelectMany(b => new[] { b.Description }.Concat(b.Options))
            .Where(line => !string.IsNullOrWhiteSpace(line) && line.Contains(target, StringComparison.Ordinal))
            .Select(line => Clip(line.Trim(), 160))
            .Distinct()
            .Take(8)
            .ToList();

        var ranked = relations
            .OrderByDescending(kv => kv.Value)
            .ThenBy(kv => kv.Key, StringComparer.Ordinal)
            .Select(kv => (kv.Key, kv.Value))
            .Take(6)
            .ToList();

        return new CharacterSetting(
            target,
            quotes.Count > 0,
            mentions,
            sourceLength,
            quotes,
            ranked,
            events,
            branches);
    }

    private static IEnumerable<string> Sentences(string text)
    {
        var start = 0;
        for (var i = 0; i < text.Length; i++)
        {
            var ch = text[i];
            if (ch is '。' or '！' or '？' or '；' or '\n' or '!' or '?' or ';')
            {
                var piece = text.Substring(start, i - start).Trim();
                if (piece.Length > 0) yield return piece;
                start = i + 1;
            }
        }
        if (start < text.Length)
        {
            var rest = text.Substring(start).Trim();
            if (rest.Length > 0) yield return rest;
        }
    }

    private static string Clip(string text, int max)
        => text.Length <= max ? text : text[..max] + "…";
}
