import {
  Field,
  MerkleTree,
  MerkleWitness,
  Poseidon,
  Bool,
  Provable,
} from 'o1js';

import {
  CITIZEN_TREE_HEIGHT,
  NULLIFIER_TREE_HEIGHT,
  PROPOSAL_TREE_HEIGHT,
  VOTE_TREE_HEIGHT,
  BUDGET_TREE_HEIGHT,
} from './constants.js';

/**
 * CONSUL Democracy on Mina - Merkle Tree Utilities
 * Merkle Tree 관련 유틸리티
 */

// ============================================
// Merkle Witness Classes
// ============================================

/**
 * 시민 레지스트리용 Merkle Witness (height 20)
 */
export class CitizenWitness extends MerkleWitness(CITIZEN_TREE_HEIGHT) {}

/**
 * Nullifier 트리용 Merkle Witness (height 20)
 */
export class NullifierWitness extends MerkleWitness(NULLIFIER_TREE_HEIGHT) {}

/**
 * 제안 트리용 Merkle Witness (height 16)
 */
export class ProposalWitness extends MerkleWitness(PROPOSAL_TREE_HEIGHT) {}

/**
 * 투표 트리용 Merkle Witness (height 20)
 */
export class VoteWitness extends MerkleWitness(VOTE_TREE_HEIGHT) {}

/**
 * 예산 트리용 Merkle Witness (height 16)
 */
export class BudgetWitness extends MerkleWitness(BUDGET_TREE_HEIGHT) {}

// ============================================
// Merkle Tree Factory
// ============================================

/**
 * 새 Merkle Tree 생성
 */
export function createMerkleTree(height: number): MerkleTree {
  return new MerkleTree(height);
}

/**
 * 시민 레지스트리 트리 생성
 */
export function createCitizenTree(): MerkleTree {
  return new MerkleTree(CITIZEN_TREE_HEIGHT);
}

/**
 * Nullifier 트리 생성
 */
export function createNullifierTree(): MerkleTree {
  return new MerkleTree(NULLIFIER_TREE_HEIGHT);
}

/**
 * 제안 트리 생성
 */
export function createProposalTree(): MerkleTree {
  return new MerkleTree(PROPOSAL_TREE_HEIGHT);
}

/**
 * 투표 트리 생성
 */
export function createVoteTree(): MerkleTree {
  return new MerkleTree(VOTE_TREE_HEIGHT);
}

/**
 * 예산 트리 생성
 */
export function createBudgetTree(): MerkleTree {
  return new MerkleTree(BUDGET_TREE_HEIGHT);
}

// ============================================
// Merkle Proof Utilities
// ============================================

/**
 * Merkle 멤버십 증명 검증
 */
export function verifyMembership(
  witness: MerkleWitness<number>,
  root: Field,
  leaf: Field
): Bool {
  const computedRoot = witness.calculateRoot(leaf);
  return computedRoot.equals(root);
}

/**
 * 빈 노드인지 확인
 */
export function isEmptyLeaf(leaf: Field): Bool {
  return leaf.equals(Field(0));
}

/**
 * Nullifier가 사용되지 않았는지 확인
 */
export function verifyNullifierNotUsed(
  witness: NullifierWitness,
  root: Field,
  nullifier: Field
): Bool {
  // 해당 위치가 비어있어야 함 (nullifier가 아직 사용되지 않음)
  const computedRoot = witness.calculateRoot(Field(0));
  return computedRoot.equals(root);
}

/**
 * Nullifier 추가 후 새 루트 계산
 */
export function computeNewNullifierRoot(
  witness: NullifierWitness,
  nullifier: Field
): Field {
  return witness.calculateRoot(nullifier);
}

// ============================================
// Indexed Merkle Tree Utilities (for sorted data)
// ============================================

/**
 * 인덱스 기반 리프 해시 계산
 */
export function computeIndexedLeaf(index: Field, value: Field): Field {
  return Poseidon.hash([index, value]);
}

/**
 * 여러 필드를 하나의 리프로 해시
 */
export function hashToLeaf(fields: Field[]): Field {
  return Poseidon.hash(fields);
}

// ============================================
// Sparse Merkle Tree Utilities
// ============================================

/**
 * Sparse Merkle Tree의 기본 루트 (모든 리프가 0)
 * 높이별로 미리 계산된 빈 트리 루트
 */
export const EMPTY_TREE_ROOTS: { [height: number]: Field } = {};

/**
 * 빈 트리 루트 초기화 (런타임에 계산)
 */
export function initEmptyRoots(): void {
  let emptyLeaf = Field(0);

  for (let h = 0; h <= 32; h++) {
    EMPTY_TREE_ROOTS[h] = emptyLeaf;
    emptyLeaf = Poseidon.hash([emptyLeaf, emptyLeaf]);
  }
}

/**
 * 특정 높이의 빈 트리 루트 반환
 */
export function getEmptyRoot(height: number): Field {
  if (Object.keys(EMPTY_TREE_ROOTS).length === 0) {
    initEmptyRoots();
  }
  return EMPTY_TREE_ROOTS[height] ?? Field(0);
}

// ============================================
// Batch Update Utilities
// ============================================

/**
 * 여러 리프 업데이트를 위한 배치 구조
 */
export interface BatchUpdate {
  index: bigint;
  oldLeaf: Field;
  newLeaf: Field;
  witness: MerkleWitness<number>;
}

/**
 * 배치 업데이트 검증
 */
export function verifyBatchUpdate(
  updates: BatchUpdate[],
  initialRoot: Field,
  finalRoot: Field
): Bool {
  let currentRoot = initialRoot;

  for (const update of updates) {
    // 현재 루트에서 이전 리프 존재 확인
    const expectedRoot = update.witness.calculateRoot(update.oldLeaf);
    if (!expectedRoot.equals(currentRoot)) {
      return Bool(false);
    }

    // 새 리프로 루트 업데이트
    currentRoot = update.witness.calculateRoot(update.newLeaf);
  }

  return currentRoot.equals(finalRoot);
}
