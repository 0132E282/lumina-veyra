// Bộ dựng 3D dùng chung cho cảnh Remotion do agent viết (kiểu phim hoạt hình 3D mềm mại). Do app tạo, đừng sửa.
import React, {useMemo} from 'react';
import {useCurrentFrame, useVideoConfig, interpolate} from 'remotion';
import {ThreeCanvas} from '@remotion/three';
import {useThree} from '@react-three/fiber';
import * as THREE from 'three';

export type Vec3 = [number, number, number];

/** Số giả ngẫu nhiên ổn định theo chỉ số (cùng kết quả mỗi lần render). */
export const rand = (index: number) => {
	const value = Math.sin(index * 12.9898 + 78.233) * 43758.5453;
	return value - Math.floor(value);
};
/** Nhịp thở/lắc nhẹ: -1..1 theo frame. */
export const wave = (frame: number, speed = 0.08, phase = 0) => Math.sin(frame * speed + phase);
/** Nhấp nháy mắt: trả về hệ số scale Y của mắt (1 = mở, ~0.1 = nhắm), chớp mỗi ~90 frame. */
export const blink = (frame: number, offset = 0) => {
	const t = (frame + offset) % 90;
	return t < 5 ? 1 - Math.sin((t / 5) * Math.PI) * 0.9 : 1;
};

/** Camera: nhìn vào `target` từ `position`. Gọi trong Stage để đổi theo frame. */
export const Camera: React.FC<{position: Vec3; target?: Vec3; fov?: number}> = ({position, target = [0, 1, 0], fov}) => {
	const camera = useThree((state) => state.camera) as THREE.PerspectiveCamera;
	camera.position.set(...position);
	if (fov && camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
	camera.lookAt(...target);
	return null;
};

/** Ánh sáng 3 điểm + bóng đổ + sương, nền trời gradient màu. */
export const Lights: React.FC<{sun?: Vec3; warm?: string; cool?: string; ambient?: number}> = ({sun = [6, 10, 7], warm = '#fff1d6', cool = '#9ec8ff', ambient = 0.55}) => (
	<>
		<ambientLight intensity={ambient} color="#ffffff" />
		<hemisphereLight args={[cool, '#7aa86a', 0.45]} />
		<directionalLight position={sun} intensity={2.1} color={warm} castShadow shadow-mapSize-width={1024} shadow-mapSize-height={1024} shadow-camera-left={-12} shadow-camera-right={12} shadow-camera-top={12} shadow-camera-bottom={-12} shadow-camera-near={0.5} shadow-camera-far={40} shadow-bias={-0.0004} />
		<directionalLight position={[-6, 4, -6]} intensity={0.9} color={cool} />
	</>
);

/** Vòm trời gradient (trên → dưới) và sương xa. */
export const Sky: React.FC<{top?: string; bottom?: string; fog?: string}> = ({top = '#4ea8ff', bottom = '#fff4d6', fog = '#d9ecff'}) => {
	const geometry = useMemo(() => {
		const sphere = new THREE.SphereGeometry(60, 32, 24);
		const colors: number[] = [];
		const a = new THREE.Color(top);
		const b = new THREE.Color(bottom);
		const position = sphere.attributes.position;
		for (let i = 0; i < position.count; i++) {
			const mix = THREE.MathUtils.clamp((position.getY(i) + 10) / 50, 0, 1);
			const color = b.clone().lerp(a, mix);
			colors.push(color.r, color.g, color.b);
		}
		sphere.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
		return sphere;
	}, [top, bottom]);
	return (
		<>
			<fog attach="fog" args={[fog, 22, 55]} />
			<mesh geometry={geometry}><meshBasicMaterial vertexColors side={THREE.BackSide} fog={false} toneMapped={false} /></mesh>
		</>
	);
};

/** Sân khấu: ThreeCanvas có bóng đổ, tone mapping điện ảnh và khử răng cưa. Đặt mọi thứ vào children. */
export const Stage: React.FC<{children: React.ReactNode; camera?: {position: Vec3; fov?: number}}> = ({children, camera = {position: [0, 3, 12], fov: 38}}) => {
	const {width, height} = useVideoConfig();
	return (
		<ThreeCanvas width={width} height={height} shadows camera={{position: camera.position, fov: camera.fov ?? 38, near: 0.1, far: 120}} gl={{antialias: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.05, outputColorSpace: THREE.SRGBColorSpace}}>
			{children}
		</ThreeCanvas>
	);
};

/** Mặt đất tròn mềm có đồi nhỏ, nhận bóng. */
export const Ground: React.FC<{color?: string; radius?: number}> = ({color = '#8fd36f', radius = 30}) => (
	<group>
		<mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow><circleGeometry args={[radius, 64]} /><meshStandardMaterial color={color} roughness={0.95} /></mesh>
		{[[-9, -6, 5], [8, -9, 7], [0, -14, 9]].map(([x, z, r], i) => (
			<mesh key={i} position={[x as number, -1.2, z as number]} scale={[1.6, 0.55, 1]} castShadow receiveShadow><sphereGeometry args={[r as number, 32, 16]} /><meshStandardMaterial color={i % 2 ? '#7cc861' : '#9adf7d'} roughness={0.95} /></mesh>
		))}
	</group>
);

/** Mây bông: vài quả cầu trắng. */
export const Cloud: React.FC<{position: Vec3; scale?: number}> = ({position, scale = 1}) => (
	<group position={position} scale={scale}>
		{([[0, 0, 0, 1.1], [1.1, -0.15, 0.1, 0.8], [-1.1, -0.2, 0, 0.85], [0.4, 0.5, -0.1, 0.8]] as number[][]).map(([x, y, z, r], i) => (
			<mesh key={i} position={[x!, y!, z!]} castShadow><sphereGeometry args={[r!, 24, 16]} /><meshStandardMaterial color="#ffffff" roughness={1} emissive="#ffffff" emissiveIntensity={0.25} /></mesh>
		))}
	</group>
);

/** Cây hoạt hình: thân + tán lá nhiều tầng. */
export const Tree: React.FC<{position: Vec3; scale?: number; leaf?: string; trunk?: string}> = ({position, scale = 1, leaf = '#4fbf6a', trunk = '#9a6a3f'}) => (
	<group position={position} scale={scale}>
		<mesh position={[0, 1.2, 0]} castShadow><cylinderGeometry args={[0.35, 0.5, 2.4, 16]} /><meshStandardMaterial color={trunk} roughness={0.9} /></mesh>
		{([[0, 3.2, 0, 1.7], [0.9, 2.7, 0.3, 1.1], [-0.9, 2.8, -0.2, 1.2], [0, 4.2, 0, 1.2]] as number[][]).map(([x, y, z, r], i) => (
			<mesh key={i} position={[x!, y!, z!]} castShadow><sphereGeometry args={[r!, 24, 18]} /><meshStandardMaterial color={leaf} roughness={0.85} /></mesh>
		))}
	</group>
);

/** Hoa có thân, nhụy và cánh; `sway` là góc lắc (dùng wave(frame)). */
export const Flower: React.FC<{position: Vec3; color?: string; scale?: number; sway?: number}> = ({position, color = '#ff7aa8', scale = 1, sway = 0}) => (
	<group position={position} scale={scale} rotation={[0, 0, sway * 0.12]}>
		<mesh position={[0, 0.6, 0]} castShadow><cylinderGeometry args={[0.05, 0.07, 1.2, 8]} /><meshStandardMaterial color="#4fae4d" roughness={0.9} /></mesh>
		<group position={[0, 1.25, 0]}>
			{Array.from({length: 6}).map((_, i) => (
				<mesh key={i} position={[Math.cos((i / 6) * Math.PI * 2) * 0.28, 0, Math.sin((i / 6) * Math.PI * 2) * 0.28]} scale={[1, 0.5, 1]} castShadow><sphereGeometry args={[0.22, 16, 12]} /><meshStandardMaterial color={color} roughness={0.6} /></mesh>
			))}
			<mesh position={[0, 0.05, 0]}><sphereGeometry args={[0.18, 16, 12]} /><meshStandardMaterial color="#ffd23f" roughness={0.5} /></mesh>
		</group>
	</group>
);

/** Mắt to long lanh (tròng trắng, đen, điểm sáng); `open` 0..1 từ blink(frame). */
export const Eye: React.FC<{position: Vec3; size?: number; open?: number; look?: [number, number]}> = ({position, size = 0.3, open = 1, look = [0, 0]}) => (
	<group position={position} scale={[1, Math.max(open, 0.08), 1]}>
		<mesh castShadow><sphereGeometry args={[size, 32, 24]} /><meshStandardMaterial color="#ffffff" roughness={0.25} /></mesh>
		<mesh position={[look[0] * size * 0.3, look[1] * size * 0.3, size * 0.55]}><sphereGeometry args={[size * 0.62, 32, 24]} /><meshStandardMaterial color="#1b1410" roughness={0.15} metalness={0.1} /></mesh>
		<mesh position={[look[0] * size * 0.3 - size * 0.18, look[1] * size * 0.3 + size * 0.22, size * 1.02]}><sphereGeometry args={[size * 0.2, 16, 12]} /><meshBasicMaterial color="#ffffff" /></mesh>
		<mesh position={[look[0] * size * 0.3 + size * 0.15, look[1] * size * 0.3 - size * 0.15, size * 1.0]}><sphereGeometry args={[size * 0.09, 12, 10]} /><meshBasicMaterial color="#ffffff" /></mesh>
	</group>
);

/** Má hồng. */
export const Cheek: React.FC<{position: Vec3; size?: number}> = ({position, size = 0.22}) => (
	<mesh position={position} scale={[1, 0.65, 0.4]}><sphereGeometry args={[size, 20, 14]} /><meshStandardMaterial color="#ff8fa8" roughness={0.8} transparent opacity={0.85} /></mesh>
);

/** Miệng cười: cung tròn nhỏ; `open` 0..1 để há miệng. */
export const Smile: React.FC<{position: Vec3; width?: number; open?: number}> = ({position, width = 0.5, open = 0}) => (
	<group position={position}>
		<mesh rotation={[0, 0, Math.PI]}><torusGeometry args={[width / 2, 0.035, 10, 24, Math.PI]} /><meshStandardMaterial color="#5a2b25" roughness={0.6} /></mesh>
		{open > 0.05 ? <mesh position={[0, -width * 0.18, -0.01]} scale={[1, open * 0.6, 0.5]}><sphereGeometry args={[width * 0.32, 16, 12]} /><meshStandardMaterial color="#7a2e32" roughness={0.6} /></mesh> : null}
	</group>
);

/** Cánh mỏng trong suốt; `flap` góc vỗ (dùng wave(frame, 1.2)). */
export const Wing: React.FC<{position: Vec3; side?: 1 | -1; flap?: number; length?: number}> = ({position, side = 1, flap = 0, length = 1}) => (
	<group position={position} rotation={[0, 0, side * (0.6 + flap * 0.5)]}>
		<mesh position={[side * length * 0.45, 0.2, 0]} scale={[length, 0.12, length * 0.55]} castShadow><sphereGeometry args={[0.5, 20, 14]} /><meshPhysicalMaterial color="#e4f4ff" transparent opacity={0.65} roughness={0.15} transmission={0.2} /></mesh>
	</group>
);

/** Hạt lấp lánh bay quanh khung (đẹp, rẻ): `area` là nửa kích thước hộp. */
export const Sparkles: React.FC<{frame: number; count?: number; area?: Vec3; color?: string}> = ({frame, count = 24, area = [8, 4, 4], color = '#fff6b0'}) => (
	<group>
		{Array.from({length: count}).map((_, i) => {
			const base: Vec3 = [(rand(i) - 0.5) * 2 * area[0], 1 + rand(i + 50) * area[1], (rand(i + 100) - 0.5) * 2 * area[2]];
			const twinkle = 0.5 + 0.5 * Math.sin(frame * 0.12 + i * 1.7);
			return <mesh key={i} position={[base[0] + Math.sin(frame * 0.02 + i) * 0.3, base[1] + Math.sin(frame * 0.03 + i * 2) * 0.4, base[2]]} scale={0.04 + twinkle * 0.06}><sphereGeometry args={[1, 8, 6]} /><meshBasicMaterial color={color} /></mesh>;
		})}
	</group>
);

/** Chuyển động vào cảnh: 0 → 1 trong `frames` khung hình, làm mượt. */
export const appear = (frame: number, start = 0, frames = 20) => interpolate(frame, [start, start + frames], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});

/** Lấy frame hiện tại để truyền xuống các thành phần. */
export const useFrame3D = () => useCurrentFrame();
