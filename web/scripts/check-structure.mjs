#!/usr/bin/env node
/**
 * 结构守卫：把「页面注册三处必须对齐」和「跳转目标必须存在」做成可跑的检查。
 *
 * 这套东西以前靠人眼：routes.ts 有、manifest.ts 漏一行 → 点进去白屏；
 * AppShell 里同名路由注册两次 → 启动直接抛；页面里 navigate('/xxx') 写了个
 * 不存在的名字 → 静默落回标题页。这三种都不会报编译错误，只会被用户撞上。
 *
 * 跑法：npm run check
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, '..');
const repo = resolve(web, '..');

const problems = [];
const note = (file, message) => problems.push(`${relative(repo, file)}: ${message}`);
const read = (file) => readFileSync(file, 'utf8');

/* 1. 路由表 ↔ 懒加载清单 */

const routesFile = join(web, 'src/lib/routes.ts');
const routesText = read(routesFile);
const routeIds = [...routesText.matchAll(/route\(['"]([^'"]+)['"]/g)].map((m) => m[1]);
const legacyAliases = [...routesText.matchAll(/^\s*'\/([\w-]+)':\s*'\//gm)].map((m) => m[1]);

const manifestFile = join(web, 'src/screens/manifest.ts');
const manifestText = read(manifestFile);
const manifestIds = [...manifestText.matchAll(/^\s*'?([\w-]+)'?:\s*'(main|section|settings-ai|settings-misc|character|character-media|story|games|save-chat)',/gm)].map(
  (m) => ({ id: m[1], group: m[2] }),
);

const handledInApp = new Set(['settings']);

for (const id of routeIds) {
  if (!manifestIds.some((m) => m.id === id) && !handledInApp.has(id)) {
    note(manifestFile, `路由 ${id} 没有在 ROUTE_GROUP 里登记（点进去会白屏）`);
  }
}
for (const { id } of manifestIds) {
  if (!routeIds.includes(id)) note(routesFile, `清单里的 ${id} 不是一条路由（永远走不到）`);
}

/* 2. 清单里的组必须在组入口里真的有这个页面 */

const groupDirs = {
  'settings-ai': 'settings-ai',
  'settings-misc': 'settings-misc',
  'character-media': 'character-media',
};

for (const { id, group } of manifestIds) {
  const dir = join(web, 'src/screens', groupDirs[group] ?? group);
  const indexFile = join(dir, 'index.tsx');
  let indexText;
  try {
    indexText = read(indexFile);
  } catch {
    note(indexFile, '组入口不存在');
    continue;
  }
  const exported = new Set([
    ...[...indexText.matchAll(/^\s*'?([\w-]+)'?:\s*[A-Z]/gm)].map((m) => m[1]),
    ...[...indexText.matchAll(/^\s*([\w-]+),?$/gm)].map((m) => m[1]),
  ]);
  if (!exported.has(id)) note(indexFile, `没有导出 ${id}`);
}

/* 3. 代码里的跳转目标必须是一条真的路由（或旧地址） */

const known = new Set([...routeIds, ...legacyAliases, 'notfound']);
const sourceFiles = [];
(function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.tsx?$/.test(entry.name)) sourceFiles.push(full);
  }
})(join(web, 'src'));

for (const file of sourceFiles) {
  if (file.endsWith('lib/routes.ts') || file.endsWith('lib/router.ts')) continue;
  const text = read(file);
  for (const m of text.matchAll(/navigate\(\s*['"`]\/([\w-]+)/g)) {
    if (!known.has(m[1])) note(file, `navigate('/${m[1]}') 不是已注册的路由`);
  }
}

/* 4. 宿主侧同名路由不能注册两次 */

const shellFile = join(repo, 'AppShell.xaml.cs');
try {
  const shellText = read(shellFile);
  const seen = new Map();
  for (const m of shellText.matchAll(/Routing\.RegisterRoute\("([^"]+)"/g)) {
    seen.set(m[1], (seen.get(m[1]) ?? 0) + 1);
  }
  for (const [name, count] of seen) {
    if (count > 1) note(shellFile, `路由 ${name} 注册了 ${count} 次（启动会抛已注册）`);
  }
} catch {
  // 只在整仓里跑；单独拿 web 目录时跳过
}

/* 5. 每页只允许一层滚动容器：PageShell 不许再包一个 .page */

const shellComponent = join(web, 'src/components/PageShell.tsx');
if (/className="page"/.test(read(shellComponent))) {
  note(shellComponent, 'PageShell 又包了一层 .page：每页会变成两层嵌套滚动');
}

if (problems.length > 0) {
  console.error('结构检查没过：');
  for (const line of problems) console.error('  · ' + line);
  process.exit(1);
}

console.log(`结构检查通过：${routeIds.length} 条路由、${manifestIds.length} 页已登记、${sourceFiles.length} 个源文件。`);
