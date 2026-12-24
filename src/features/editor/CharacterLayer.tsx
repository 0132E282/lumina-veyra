import type { CharacterAnimation, CharacterItem } from '@/features/editor/timelineModel.ts';
import { Canvas } from '@react-three/fiber';

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Arm angles (radians around Z) and body motion for a pose at `t` seconds; pure, so the same playhead always draws the same frame. */
export function poseAt(animation: CharacterAnimation, t: number) {
  switch (animation) {
    case 'wave':
      return { bob: Math.sin(t * 2) * 0.02, spin: 0, left: 0.25, right: 2.5 + Math.sin(t * 8) * 0.35 };
    case 'dance':
      return {
        bob: Math.abs(Math.sin(t * 5)) * 0.18,
        spin: Math.sin(t * 2.5) * 0.6,
        left: 2.2 + Math.sin(t * 5) * 0.5,
        right: 2.2 - Math.sin(t * 5) * 0.5,
      };
    default:
      return {
        bob: Math.sin(t * 2) * 0.03,
        spin: 0,
        left: 0.25 + Math.sin(t * 2) * 0.05,
        right: 0.25 - Math.sin(t * 2) * 0.05,
      };
  }
}

function Character({
  item,
  seconds,
  slot,
  slots,
}: {
  item: CharacterItem;
  seconds: number;
  slot: number;
  slots: number;
}) {
  const pose = poseAt(item.animation, seconds);
  const opacity = clamp(item.transform.opacityPct / 100, 0, 1);
  const scale = clamp(item.transform.widthPct / 100, 0.1, 3);
  const material = <meshStandardMaterial color={item.color} transparent={opacity < 1} opacity={opacity} />;
  const skin = <meshStandardMaterial color="#ffd9b8" transparent={opacity < 1} opacity={opacity} />;
  return (
    <group
      position={[(slot - (slots - 1) / 2) * 2.2, -1 + pose.bob, 0]}
      scale={scale}
      rotation={[0, pose.spin, (item.transform.rotationDeg * Math.PI) / 180]}
    >
      <mesh position={[0, 1, 0]}>
        <capsuleGeometry args={[0.5, 0.9, 8, 16]} />
        {material}
      </mesh>
      <mesh position={[0, 2.25, 0]}>
        <sphereGeometry args={[0.5, 24, 24]} />
        {skin}
      </mesh>
      <mesh position={[-0.17, 2.32, 0.44]}>
        <sphereGeometry args={[0.07, 12, 12]} />
        <meshStandardMaterial color="#222" />
      </mesh>
      <mesh position={[0.17, 2.32, 0.44]}>
        <sphereGeometry args={[0.07, 12, 12]} />
        <meshStandardMaterial color="#222" />
      </mesh>
      <group position={[-0.62, 1.55, 0]} rotation={[0, 0, pose.left]}>
        <mesh position={[0, -0.4, 0]}>
          <capsuleGeometry args={[0.13, 0.6, 6, 12]} />
          {skin}
        </mesh>
      </group>
      <group position={[0.62, 1.55, 0]} rotation={[0, 0, -pose.right]}>
        <mesh position={[0, -0.4, 0]}>
          <capsuleGeometry args={[0.13, 0.6, 6, 12]} />
          {skin}
        </mesh>
      </group>
      <mesh position={[-0.22, 0.1, 0]}>
        <capsuleGeometry args={[0.15, 0.5, 6, 12]} />
        {material}
      </mesh>
      <mesh position={[0.22, 0.1, 0]}>
        <capsuleGeometry args={[0.15, 0.5, 6, 12]} />
        {material}
      </mesh>
    </group>
  );
}

/** Transparent WebGL layer over the video frame: draws the characters active at the playhead. */
export default function CharacterLayer({ items, playheadMs }: { items: CharacterItem[]; playheadMs: number }) {
  return (
    <Canvas
      className="pointer-events-none! absolute! inset-0"
      frameloop="demand"
      gl={{ alpha: true, antialias: true }}
      camera={{ position: [0, 1.3, 7], fov: 35 }}
      aria-hidden="true"
    >
      <ambientLight intensity={1.1} />
      <directionalLight position={[3, 5, 4]} intensity={1.6} />
      {items.map((item, index) => (
        <Character
          key={item.id}
          item={item}
          seconds={Math.max(0, playheadMs - item.startMs) / 1000}
          slot={index}
          slots={items.length}
        />
      ))}
    </Canvas>
  );
}
