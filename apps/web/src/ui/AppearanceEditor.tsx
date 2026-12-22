import { useState } from 'react';
import {
  BOTTOM_STYLES,
  EYE_STYLES,
  HAIR_STYLES,
  PALETTES,
  TOP_STYLES,
  type Appearance,
  type BottomStyle,
  type EyeStyle,
  type HairStyle,
  type PaletteKey,
  type TopStyle,
} from '@doit/shared';
import { AvatarCanvas, type AvatarCrop } from './AvatarCanvas';

const HAIR_LABEL: Record<HairStyle, string> = {
  short: '짧은 머리',
  long: '긴 머리',
  spiky: '삐죽 머리',
  bob: '단발',
  sidepart: '쉼표 머리',
  mash: '댄디컷',
  twoblock: '투블럭',
  wolf: '울프컷',
  buzz: '반삭',
  curly: '뽀글 펌',
  ponytail: '포니테일',
  twintail: '트윈테일',
  bun: '똥머리',
  hime: '히메컷',
  wavy: '웨이브',
  braids: '땋은 머리',
};
const TOP_LABEL: Record<TopStyle, string> = {
  tee: '티셔츠',
  stripe: '줄무늬 티',
  shirt: '셔츠+넥타이',
  hoodie: '후드티',
  sweater: '니트',
  cardigan: '가디건',
  vest: '니트 조끼',
  blazer: '교복 재킷',
  jacket: '점퍼',
  dress: '원피스',
};
const BOTTOM_LABEL: Record<BottomStyle, string> = { pants: '바지', wide: '와이드 팬츠', shorts: '반바지', skirt: '치마', longskirt: '롱스커트' };
const EYE_LABEL: Record<EyeStyle, string> = { dot: '기본', sparkle: '반짝 눈', lash: '속눈썹', smile: '웃는 눈', calm: '차분한 눈' };

type Tab = 'face' | 'hair' | 'top' | 'bottom' | 'shoes';
const TABS: { id: Tab; label: string }[] = [
  { id: 'hair', label: '헤어' },
  { id: 'face', label: '얼굴' },
  { id: 'top', label: '상의' },
  { id: 'bottom', label: '하의' },
  { id: 'shoes', label: '신발' },
];

/** 헤어 미리보기는 살짝 옆으로 돌려 뒷머리(묶은 머리)도 보이게 */
const HAIR_TILE_ANGLE = 1.9;
const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className="label">{title}</span>
        {note && <span className="text-[10px] text-dim">{note}</span>}
      </div>
      {children}
    </div>
  );
}

/** 스타일 한 칸: 지금 외형에 그 스타일만 바꿔 입힌 미리보기 + 이름 */
function StyleTile({ look, crop, label, on, onClick, facing }: { look: Appearance; crop: AvatarCrop; label: string; on: boolean; onClick: () => void; facing?: number }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={on}
      className={`flex min-w-0 flex-col items-center gap-0.5 rounded-lg bg-black/20 px-0.5 pb-1 pt-0.5 transition ${on ? 'ring-2 ring-accent ring-offset-2 ring-offset-[#21170f]' : 'ring-1 ring-white/10 hover:ring-white/30'}`}
    >
      <AvatarCanvas appearance={look} size={50} crop={crop} facing={facing} />
      <span className={`w-full truncate text-center text-[10px] leading-tight ${on ? 'text-accent-soft' : 'text-muted'}`}>{label}</span>
    </button>
  );
}

function StyleGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-[repeat(auto-fill,minmax(60px,1fr))] gap-2">{children}</div>;
}

function Swatches({ k, value, onPick }: { k: PaletteKey; value: number; onPick: (i: number) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {PALETTES[k].map((c, i) => (
        <button
          key={i}
          aria-label={`색 ${i + 1}`}
          aria-pressed={value === i}
          onClick={() => onPick(i)}
          className={`h-7 w-7 rounded-md transition ${value === i ? 'ring-2 ring-accent ring-offset-2 ring-offset-[#21170f]' : 'ring-1 ring-white/10 hover:ring-white/30'}`}
          style={{ background: hex(c) }}
        />
      ))}
    </div>
  );
}

export function AppearanceEditor({ value, onChange }: { value: Appearance; onChange: (a: Appearance) => void }) {
  const [tab, setTab] = useState<Tab>('hair');
  const set = (patch: Partial<Appearance>) => onChange({ ...value, ...patch });
  const dress = value.topStyle === 'dress';

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={`chip ${tab === t.id ? 'on' : ''}`}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'hair' && (
        <>
          <Section title="헤어 스타일">
            <StyleGrid>
              {HAIR_STYLES.map((h) => (
                <StyleTile key={h} look={{ ...value, hairStyle: h }} crop="bust" facing={HAIR_TILE_ANGLE} label={HAIR_LABEL[h]} on={value.hairStyle === h} onClick={() => set({ hairStyle: h })} />
              ))}
            </StyleGrid>
          </Section>
          <Section title="헤어 색">
            <Swatches k="hair" value={value.hair} onPick={(i) => set({ hair: i })} />
          </Section>
        </>
      )}

      {tab === 'face' && (
        <>
          <Section title="피부">
            <Swatches k="skin" value={value.skin} onPick={(i) => set({ skin: i })} />
          </Section>
          <Section title="눈">
            <StyleGrid>
              {EYE_STYLES.map((e) => (
                <StyleTile key={e} look={{ ...value, eyes: e }} crop="face" label={EYE_LABEL[e]} on={value.eyes === e} onClick={() => set({ eyes: e })} />
              ))}
            </StyleGrid>
          </Section>
          <Section title="볼터치">
            <div className="flex gap-1.5">
              <button onClick={() => set({ blush: false })} aria-pressed={!value.blush} className={`chip ${!value.blush ? 'on' : ''}`}>
                없음
              </button>
              <button onClick={() => set({ blush: true })} aria-pressed={value.blush} className={`chip ${value.blush ? 'on' : ''}`}>
                발그레
              </button>
            </div>
          </Section>
        </>
      )}

      {tab === 'top' && (
        <>
          <Section title="상의 종류">
            <StyleGrid>
              {TOP_STYLES.map((t) => (
                <StyleTile key={t} look={{ ...value, topStyle: t }} crop="torso" label={TOP_LABEL[t]} on={value.topStyle === t} onClick={() => set({ topStyle: t })} />
              ))}
            </StyleGrid>
          </Section>
          <Section title="상의 색">
            <Swatches k="top" value={value.top} onPick={(i) => set({ top: i })} />
          </Section>
        </>
      )}

      {tab === 'bottom' && (
        <>
          <Section title="하의 종류">
            {dress ? (
              <p className="rounded-lg bg-black/20 px-3 py-2 text-[11px] text-muted ring-1 ring-white/10">원피스를 입는 동안엔 하의 대신 원피스 치마가 보여요. 상의를 바꾸면 다시 고를 수 있어요.</p>
            ) : (
              <StyleGrid>
                {BOTTOM_STYLES.map((b) => (
                  <StyleTile key={b} look={{ ...value, bottomStyle: b }} crop="legs" label={BOTTOM_LABEL[b]} on={value.bottomStyle === b} onClick={() => set({ bottomStyle: b })} />
                ))}
              </StyleGrid>
            )}
          </Section>
          <Section title={dress ? '니삭스 색' : '하의 색'} note={dress ? '원피스일 땐 무릎 양말 색이 돼요' : undefined}>
            <Swatches k="bottom" value={value.bottom} onPick={(i) => set({ bottom: i })} />
          </Section>
        </>
      )}

      {tab === 'shoes' && (
        <Section title="신발 색">
          <Swatches k="shoes" value={value.shoes} onPick={(i) => set({ shoes: i })} />
        </Section>
      )}
    </div>
  );
}
