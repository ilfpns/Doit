// 닉네임·외형 선점 기록 채우기: 중복 막기 기능 전에 만든 예전 계정은 선점(names/, looks/)이 없어서
// 새 계정이 같은 이름·외형으로 만들어질 수 있었다. 이 스크립트가 빈 선점을 채우고, 이미 겹친 계정은 목록으로 보여 준다.
// 사용: npm run backfill-claims -- [projectId]        ← 미리보기 (겹친 계정 목록 + 채울 개수)
//       npm run backfill-claims -- [projectId] --yes  ← 실제로 채움 (겹친 이름은 먼저 만든 계정이 가짐)
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { appearanceKey, nicknameKey } from '@doit/shared';

const require = createRequire(import.meta.url);
const { getAccessToken } = require('firebase-tools/lib/auth');
const args = process.argv.slice(2);
const apply = args.includes('--yes');
const PID = args.find((a) => !a.startsWith('--')) ?? 'doit-ceef6';
const refresh = process.env.FIREBASE_TOKEN ?? readFileSync(`${process.env.HOME}/.config/doit/firebase-token`, 'utf8').trim();
const { access_token } = await getAccessToken(refresh, ['https://www.googleapis.com/auth/cloud-platform']);
const H = { Authorization: `Bearer ${access_token}`, 'x-goog-user-project': PID, 'Content-Type': 'application/json' };
const base = `https://firestore.googleapis.com/v1/projects/${PID}/databases/(default)/documents`;

type U = { uid: string; name: string; look: string; at: string };
const r = await (await fetch(`${base}/users?pageSize=1000&mask.fieldPaths=name&mask.fieldPaths=appearance&mask.fieldPaths=createdAt`, { headers: H })).json();
const users: U[] = (r.documents ?? []).map((d: any) => {
  const a = d.fields?.appearance?.mapValue?.fields ?? {};
  const num = (k: string) => Number(a[k]?.integerValue ?? a[k]?.doubleValue ?? 0);
  return {
    uid: d.name.split('/').pop(),
    name: d.fields?.name?.stringValue ?? '',
    look: appearanceKey({ skin: num('skin'), hair: num('hair'), hairStyle: a.hairStyle?.stringValue, top: num('top'), bottom: num('bottom'), shoes: num('shoes'), topStyle: a.topStyle?.stringValue, bottomStyle: a.bottomStyle?.stringValue, eyes: a.eyes?.stringValue, blush: a.blush?.booleanValue } as never),
    at: d.fields?.createdAt?.timestampValue ?? '',
  };
});
users.sort((x, y) => x.at.localeCompare(y.at));

const group = (keyOf: (u: U) => string) => {
  const m = new Map<string, U[]>();
  for (const u of users) {
    const k = keyOf(u);
    if (k) m.set(k, [...(m.get(k) ?? []), u]);
  }
  return m;
};
const names = group((u) => nicknameKey(u.name));
const looks = group((u) => u.look);
const short = (u: U) => `${u.name} (uid:${u.uid.slice(0, 6)}, ${u.at.slice(0, 16).replace('T', ' ')})`;

const dupNames = [...names.values()].filter((l) => l.length > 1);
const dupLooks = [...looks.values()].filter((l) => l.length > 1);
console.log(`사용자 ${users.length}명`);
console.log(dupNames.length ? '\n같은 닉네임을 쓰는 계정:' : '\n같은 닉네임 계정: 없음');
for (const l of dupNames) console.log('  -', l.map(short).join('  /  '));
console.log(dupLooks.length ? '\n같은 외형을 쓰는 계정:' : '\n같은 외형 계정: 없음');
for (const l of dupLooks) console.log('  -', l.map(short).join('  /  '));
if (dupNames.length || dupLooks.length) console.log('\n→ 중복 가입이면 인원 탭에서 사람을 눌러 "계정 지우기"로 정리하세요 (작업 기록은 남아요).');

let wrote = 0;
for (const [col, m] of [['names', names], ['looks', looks]] as const) {
  for (const [key, l] of m) {
    const owner = l[0]!; // 먼저 만든 계정이 가진다
    const cur = await (await fetch(`${base}/${col}/${encodeURIComponent(key)}`, { headers: H })).json();
    if (cur.fields?.uid?.stringValue) continue;
    wrote++;
    if (apply)
      await fetch(`${base}/${col}/${encodeURIComponent(key)}`, {
        method: 'PATCH',
        headers: H,
        body: JSON.stringify({ fields: { uid: { stringValue: owner.uid }, at: { timestampValue: new Date().toISOString() } } }),
      });
  }
}
console.log(`\n비어 있는 선점 ${wrote}개 ${apply ? '채웠어요' : '를 채울 수 있어요. 실제로 채우려면 끝에 --yes 를 붙여 다시 실행하세요.'}`);
