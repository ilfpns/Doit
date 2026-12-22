import { useMemo } from 'react';
import { equippedItems, type Appearance, type Equipped, type ItemDef } from '@doit/shared';
import { avatarPolys, itemPolys, type Facing, type Pose } from '../game/avatar/model';
import { PolyCanvas } from './PolyCanvas';

/** 잘라 보여줄 부분: 전신, 머리, 얼굴, 그리고 외형 고르기 미리보기용(머리+어깨, 상체, 다리) */
export type AvatarCrop = 'full' | 'head' | 'face' | 'bust' | 'torso' | 'legs';
const VIEWS: Record<AvatarCrop, { x0: number; x1: number; y0: number; y1: number }> = {
  full: { x0: -26, x1: 26, y0: -72, y1: 6 },
  head: { x0: -13, x1: 13, y0: -66, y1: -38 },
  // face: 머리 꼭대기보다 얼굴이 보이게 조금 아래를 자른다 (인원 목록 프로필)
  face: { x0: -12, x1: 12, y0: -60, y1: -36 },
  bust: { x0: -16, x1: 16, y0: -64, y1: -30 },
  torso: { x0: -16, x1: 16, y0: -50, y1: -16 },
  legs: { x0: -16, x1: 16, y0: -32, y1: 4 },
};

/** 복셀 캐릭터 (게임과 같은 모델). crop='head'면 얼굴 초상화. */
export function AvatarCanvas({
  appearance,
  size,
  facing = 'pr',
  pose = 'stand',
  crop = 'full',
  equipped,
}: {
  appearance: Appearance;
  size: number;
  facing?: Facing | number;
  pose?: Pose;
  crop?: AvatarCrop;
  equipped?: Equipped;
}) {
  // 객체가 새로 만들어져도 내용이 같으면 다시 그리지 않는다 (복셀 그리기는 무겁다)
  const key = JSON.stringify(equipped ?? {});
  const look = JSON.stringify(appearance);
  const polys = useMemo(() => avatarPolys(appearance, facing, pose, 0, equippedItems(equipped)), [look, facing, pose, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return <PolyCanvas polys={polys} size={size} view={VIEWS[crop]} pad={0} />;
}

/** 상점 아이템 아이콘: 아이템 복셀만 따로 그린다 */
export function ItemIcon({ item, size = 40 }: { item: ItemDef; size?: number }) {
  const polys = useMemo(() => itemPolys(item, 'pr'), [item]);
  return <PolyCanvas polys={polys} size={size} pad={0.12} />;
}
