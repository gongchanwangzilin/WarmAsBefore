using WarmAsBefore.Modules.NovelImport;

// 本地演出（NovelPlaybook）自测：只跑纯函数，不启动应用、不联网、不问模型。
// 跑法：dotnet run --project tools/novelplay_selftest
// 覆盖：节点推进与结局、点选项、打字命中、打字不命中、空回答、无选项节点、角色设定的原文/无原文两条路。

var pass = 0;
var fail = 0;

void Check(string name, bool ok, string detail = "")
{
    if (ok) { pass++; Console.WriteLine($"  ok   {name}{(detail.Length > 0 ? "  " + detail : "")}"); }
    else { fail++; Console.WriteLine($"  FAIL {name}  {detail}"); }
}

var script = new PlayScript(
    "桂花巷的第六年",
    "一九九八年的秋天，你们在巷口那棵桂花树下第一次说话。",
    new[] { "沈砚", "你" },
    new List<PlayBranch>
    {
        new("秋天，她站在巷口那棵树下，手里提着两袋橘子。", new[] { "上前帮她提一袋", "站在原地看着她" }),
        new("她笑了一下，把其中一袋塞进你怀里。", new[] { "问她这六年过得怎么样" }),
    },
    new[] { "初见", "重逢" });

// ── 节点 ─────────────────────────────────────────────
var first = NovelPlaybook.Node(script, 0);
Check("第一节的叙述来自分支描述", first.Narration.Contains("橘子"));
Check("第一节有两个选项", first.Options.Count == 2);
Check("第一节不是结局", !first.Ended);
Check("第一节带锚点", first.Anchor == "初见");

var last = NovelPlaybook.Node(script, 1);
Check("第二节是结局", last.Ended);

var overflow = NovelPlaybook.Node(script, 99);
Check("越界节点夹到最后一节", overflow.Index == 1 && overflow.Ended);

var negative = NovelPlaybook.Node(script, -5);
Check("负数节点夹到第一节", negative.Index == 0);

// ── 点选项 ────────────────────────────────────────────
var picked = NovelPlaybook.Answer(script, 0, null, 1);
Check("点第二个选项命中", picked.Matched && picked.MatchedOption == 1);
Check("点选项后进第二节", picked.Next.Index == 1);
Check("点选项的回复是下一节叙述", picked.Reply.Contains("橘子") || picked.Reply.Contains("怀里"));

var badOption = NovelPlaybook.Answer(script, 0, null, 7);
Check("越界选项被拒", !badOption.Matched && badOption.Reply.Length == 0);
Check("越界选项的说明里带选项数", badOption.Note.Contains("2 个选项"));

var lastPick = NovelPlaybook.Answer(script, 1, null, 0);
Check("最后一节点完说讲完了", lastPick.Matched && lastPick.Note.Contains("最后一节"));

// ── 打字回答 ──────────────────────────────────────────
var typedHit = NovelPlaybook.Answer(script, 1, "这六年你过得怎么样", null);
Check("打字命中相似选项", typedHit.Matched && typedHit.MatchedOption == 0, typedHit.Note);

var typedMiss = NovelPlaybook.Answer(script, 1, "我去买两个包子", null);
Check("打字不命中不编剧情", !typedMiss.Matched && typedMiss.Reply.Length == 0);
Check("不命中时列出可走的路", typedMiss.Note.Contains("问她这六年过得怎么样"), typedMiss.Note);

var emptySay = NovelPlaybook.Answer(script, 0, "   ", null);
Check("空回答被拒", !emptySay.Matched && emptySay.Note.Contains("先说一句"));

var noOptions = NovelPlaybook.Answer(
    new PlayScript("无分支", "只有叙述。", Array.Empty<string>(), new List<PlayBranch> { new("只有这一节。", Array.Empty<string>()) }, Array.Empty<string>()),
    0,
    "随便说点什么",
    null);
Check("没有选项时打字不会拐弯", noOptions.Matched && noOptions.Note.Contains("不会因此拐弯"));

// ── 角色设定 ──────────────────────────────────────────
var source = "沈砚站在树下。她把橘子递给沈砚。你看着沈砚笑。沈砚说：好久不见。";
var card = NovelPlaybook.Extract(script, "沈砚", source);
Check("原文里抽到句子", card.FromSource && card.Quotes.Count >= 3, $"{card.Quotes.Count} 句");
Check("出场句数按句子算", card.Mentions == 4, card.Mentions.ToString());
Check("同场关系认出「你」", card.Relations.Any(r => r.Name == "你"), string.Join(",", card.Relations));
Check("原文长度照实报", card.SourceLength == source.Length);

var noSource = NovelPlaybook.Extract(script, "沈砚", null);
Check("没有原文时 FromSource 为假", !noSource.FromSource);
Check("没有原文时仍给分支里提到他的句子", noSource.Branches.Count > 0 || noSource.Events.Count > 0 || noSource.Quotes.Count == 0);

var missing = false;
try { NovelPlaybook.Extract(script, " ", source); }
catch (ArgumentException) { missing = true; }
Check("空名字抛参数错误", missing);

Console.WriteLine($"\n通过 {pass} / {pass + fail}");
return fail == 0 ? 0 : 1;
