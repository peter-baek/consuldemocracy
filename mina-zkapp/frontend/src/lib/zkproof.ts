/**
 * Zero Knowledge Proof Utilities
 *
 * 브라우저에서 ZK 증명 생성
 */

import { Field, Poseidon, MerkleTree, MerkleWitness, PrivateKey } from 'o1js';

// Merkle Tree Heights (contracts와 동일)
export const CITIZEN_TREE_HEIGHT = 20;
export const NULLIFIER_TREE_HEIGHT = 20;

// Merkle Witness Classes
export class CitizenWitness extends MerkleWitness(CITIZEN_TREE_HEIGHT) {}
export class NullifierWitness extends MerkleWitness(NULLIFIER_TREE_HEIGHT) {}

/**
 * 랜덤 비밀 값 생성
 */
export function generateSecret(): Field {
  return Field.random();
}

/**
 * 시민 commitment 계산
 */
export function computeCommitment(
  secret: Field,
  birthYear: Field,
  district: Field
): Field {
  return Poseidon.hash([secret, birthYear, district]);
}

/**
 * Nullifier 계산 (중복 투표 방지)
 */
export function computeNullifier(secret: Field, pollId: Field): Field {
  return Poseidon.hash([secret, pollId]);
}

/**
 * 시민 리프 해시 계산
 */
export function computeCitizenLeaf(
  commitment: Field,
  verificationLevel: Field,
  registeredAt: bigint,
  expiresAt: bigint
): Field {
  return Poseidon.hash([
    commitment,
    verificationLevel,
    Field(registeredAt),
    Field(expiresAt),
  ]);
}

/**
 * 투표 옵션 해시 계산
 */
export function computeOptionHash(optionId: Field, contentHash: Field): Field {
  return Poseidon.hash([optionId, contentHash]);
}

/**
 * 제안 해시 계산
 */
export function computeProposalHash(
  id: Field,
  contentHash: Field,
  authorCommitment: Field,
  supportCount: bigint,
  oppositionCount: bigint,
  createdAt: bigint,
  status: Field
): Field {
  return Poseidon.hash([
    id,
    contentHash,
    authorCommitment,
    Field(supportCount),
    Field(oppositionCount),
    Field(createdAt),
    status,
  ]);
}

/**
 * 예산 할당 해시 계산
 */
export function computeAllocationHash(investmentId: Field, amount: bigint): Field {
  return Poseidon.hash([investmentId, Field(amount)]);
}

/**
 * 여러 할당의 Merkle Root 계산
 */
export function computeAllocationsRoot(
  allocations: Array<{ investmentId: Field; amount: bigint }>
): Field {
  const tree = new MerkleTree(8); // 최대 256개 할당

  allocations.forEach((alloc, index) => {
    const hash = computeAllocationHash(alloc.investmentId, alloc.amount);
    tree.setLeaf(BigInt(index), hash);
  });

  return tree.getRoot();
}

/**
 * 시민 Merkle Witness 생성
 */
export function createCitizenWitness(
  tree: MerkleTree,
  index: bigint
): CitizenWitness {
  const witness = tree.getWitness(index);
  return new CitizenWitness(witness);
}

/**
 * Nullifier Merkle Witness 생성
 */
export function createNullifierWitness(
  tree: MerkleTree,
  index: bigint
): NullifierWitness {
  const witness = tree.getWitness(index);
  return new NullifierWitness(witness);
}

/**
 * 나이 검증
 */
export function verifyAge(birthYear: number, minAge: number, currentYear: number): boolean {
  const age = currentYear - birthYear;
  return age >= minAge;
}

/**
 * 거주지 검증
 */
export function verifyResidency(district: number, requiredDistrict: number): boolean {
  if (requiredDistrict === 0) return true; // 0이면 모든 지역 허용
  return district === requiredDistrict;
}

/**
 * 자격 요건 통합 검증
 */
export function verifyEligibility(
  birthYear: number,
  district: number,
  minAge: number,
  currentYear: number,
  requiredDistrict: number,
  verificationLevel: number,
  minVerificationLevel: number
): boolean {
  const ageOk = verifyAge(birthYear, minAge, currentYear);
  const residencyOk = verifyResidency(district, requiredDistrict);
  const levelOk = verificationLevel >= minVerificationLevel;

  return ageOk && residencyOk && levelOk;
}

/**
 * 비밀 값 안전하게 저장 (로컬 스토리지, 암호화)
 */
export async function secureStoreSecret(
  secret: Field,
  password: string
): Promise<string> {
  const secretStr = secret.toString();

  // Web Crypto API를 사용한 암호화
  const encoder = new TextEncoder();
  const data = encoder.encode(secretStr);

  // 패스워드에서 키 파생
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits', 'deriveKey']
  );

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));

  const key = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );

  const encryptedData = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    data
  );

  // salt + iv + encrypted data를 base64로 인코딩
  const combined = new Uint8Array([
    ...salt,
    ...iv,
    ...new Uint8Array(encryptedData),
  ]);

  return btoa(String.fromCharCode(...combined));
}

/**
 * 비밀 값 복호화
 */
export async function secureRetrieveSecret(
  encryptedData: string,
  password: string
): Promise<Field> {
  const combined = new Uint8Array(
    atob(encryptedData)
      .split('')
      .map((c) => c.charCodeAt(0))
  );

  const salt = combined.slice(0, 16);
  const iv = combined.slice(16, 28);
  const data = combined.slice(28);

  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits', 'deriveKey']
  );

  const key = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );

  const decryptedData = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    data
  );

  const decoder = new TextDecoder();
  const secretStr = decoder.decode(decryptedData);

  return Field(secretStr);
}
