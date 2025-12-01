import {
  Field,
  Struct,
  PublicKey,
  UInt64,
  UInt32,
  Bool,
  Poseidon,
  Signature,
  CircuitString,
} from 'o1js';

/**
 * CONSUL Democracy on Mina - Common Types
 * 공통 데이터 구조체 정의
 */

// ============================================
// Citizen (시민) 관련 타입
// ============================================

/**
 * 시민 자격 증명 구조체
 * - 실제 개인정보는 저장하지 않음
 * - commitment만 저장하여 프라이버시 보장
 */
export class CitizenCredential extends Struct({
  commitment: Field, // hash(secret + birthYear + district)
  verificationLevel: Field, // 검증 수준 (0-4)
  registeredAt: UInt64, // 등록 시간
  expiresAt: UInt64, // 만료 시간
}) {
  /**
   * 새 시민 자격 증명 생성
   */
  static create(
    secret: Field,
    birthYear: Field,
    district: Field,
    verificationLevel: Field,
    registeredAt: UInt64,
    expiresAt: UInt64
  ): CitizenCredential {
    const commitment = Poseidon.hash([secret, birthYear, district]);
    return new CitizenCredential({
      commitment,
      verificationLevel,
      registeredAt,
      expiresAt,
    });
  }

  /**
   * commitment 해시 계산
   */
  static computeCommitment(
    secret: Field,
    birthYear: Field,
    district: Field
  ): Field {
    return Poseidon.hash([secret, birthYear, district]);
  }

  /**
   * 유효성 검사
   */
  isValid(currentTime: UInt64): Bool {
    return currentTime.lessThan(this.expiresAt);
  }

  /**
   * Merkle leaf hash
   */
  hash(): Field {
    return Poseidon.hash([
      this.commitment,
      this.verificationLevel,
      this.registeredAt.value,
      this.expiresAt.value,
    ]);
  }
}

// ============================================
// Proposal (제안) 관련 타입
// ============================================

/**
 * 제안 구조체
 */
export class Proposal extends Struct({
  id: Field,
  contentHash: Field, // IPFS hash of proposal content
  authorCommitment: Field, // 익명 저자 commitment
  supportCount: UInt64,
  oppositionCount: UInt64,
  createdAt: UInt64,
  expiresAt: UInt64,
  status: Field, // STATUS enum
  categoryId: Field,
}) {
  /**
   * Merkle leaf hash
   */
  hash(): Field {
    return Poseidon.hash([
      this.id,
      this.contentHash,
      this.authorCommitment,
      this.supportCount.value,
      this.oppositionCount.value,
      this.createdAt.value,
      this.status,
    ]);
  }

  /**
   * 총 투표 수
   */
  totalVotes(): UInt64 {
    return this.supportCount.add(this.oppositionCount);
  }
}

// ============================================
// Poll (투표) 관련 타입
// ============================================

/**
 * 투표 옵션
 */
export class PollOption extends Struct({
  optionId: Field,
  contentHash: Field, // 옵션 내용 해시
  voteCount: UInt64,
}) {
  hash(): Field {
    return Poseidon.hash([this.optionId, this.contentHash, this.voteCount.value]);
  }
}

/**
 * 투표 설정
 */
export class Poll extends Struct({
  id: Field,
  titleHash: Field, // 투표 제목 해시
  descriptionHash: Field, // 설명 해시
  creatorCommitment: Field, // 생성자 commitment
  optionsRoot: Field, // 옵션들의 Merkle root
  eligibleVotersRoot: Field, // 투표 자격자 Merkle root
  nullifierRoot: Field, // 중복 투표 방지
  voteType: Field, // 투표 유형
  startTime: UInt64,
  endTime: UInt64,
  totalVotes: UInt64,
  status: Field,
}) {
  hash(): Field {
    return Poseidon.hash([
      this.id,
      this.titleHash,
      this.optionsRoot,
      this.eligibleVotersRoot,
      this.nullifierRoot,
      this.status,
    ]);
  }

  /**
   * 투표 기간 중인지 확인
   */
  isActive(currentTime: UInt64): Bool {
    const afterStart = currentTime.greaterThanOrEqual(this.startTime);
    const beforeEnd = currentTime.lessThanOrEqual(this.endTime);
    return afterStart.and(beforeEnd);
  }
}

/**
 * 개별 투표 기록 (익명)
 */
export class VoteRecord extends Struct({
  pollId: Field,
  optionId: Field,
  nullifier: Field, // 중복 방지용 (공개되지만 익명)
  timestamp: UInt64,
}) {
  /**
   * Nullifier 계산
   */
  static computeNullifier(voterSecret: Field, pollId: Field): Field {
    return Poseidon.hash([voterSecret, pollId]);
  }

  hash(): Field {
    return Poseidon.hash([this.pollId, this.optionId, this.nullifier]);
  }
}

// ============================================
// Budget (예산) 관련 타입
// ============================================

/**
 * 예산 투자 제안
 */
export class BudgetInvestment extends Struct({
  id: Field,
  titleHash: Field,
  descriptionHash: Field,
  requestedAmount: UInt64, // 요청 금액
  categoryId: Field,
  districtId: Field, // 지역
  authorCommitment: Field,
  voteCount: UInt64,
  status: Field,
  feasibilityScore: Field, // 실현 가능성 점수 (0-100)
}) {
  hash(): Field {
    return Poseidon.hash([
      this.id,
      this.titleHash,
      this.requestedAmount.value,
      this.categoryId,
      this.districtId,
      this.voteCount.value,
      this.status,
    ]);
  }
}

/**
 * 예산 주기 (Phase)
 */
export class BudgetPhase extends Struct({
  phaseId: Field, // 1: 정보, 2: 제안, 3: 투표, 4: 결과
  name: Field, // 해시된 이름
  startTime: UInt64,
  endTime: UInt64,
}) {}

/**
 * 예산 투표 (여러 제안에 배분)
 */
export class BudgetVote extends Struct({
  nullifier: Field,
  allocations: Field, // Merkle root of allocations
  totalAllocated: UInt64,
  timestamp: UInt64,
}) {}

// ============================================
// Oracle 관련 타입
// ============================================

/**
 * Oracle 서명 데이터
 */
export class OracleAttestation extends Struct({
  oraclePublicKey: PublicKey,
  data: Field, // 증명할 데이터
  timestamp: UInt64,
  signature: Signature,
}) {
  /**
   * 서명 검증
   */
  verify(): Bool {
    return this.signature.verify(this.oraclePublicKey, [this.data, this.timestamp.value]);
  }
}

// ============================================
// Event 타입 (Off-chain 인덱싱용)
// ============================================

/**
 * 시민 등록 이벤트
 */
export class CitizenRegisteredEvent extends Struct({
  commitment: Field,
  verificationLevel: Field,
  timestamp: UInt64,
}) {}

/**
 * 투표 생성 이벤트
 */
export class PollCreatedEvent extends Struct({
  pollId: Field,
  titleHash: Field,
  startTime: UInt64,
  endTime: UInt64,
}) {}

/**
 * 투표 완료 이벤트
 */
export class VoteCastEvent extends Struct({
  pollId: Field,
  optionId: Field,
  nullifier: Field,
  timestamp: UInt64,
}) {}

/**
 * 제안 생성 이벤트
 */
export class ProposalCreatedEvent extends Struct({
  proposalId: Field,
  contentHash: Field,
  authorCommitment: Field,
  timestamp: UInt64,
}) {}

/**
 * 제안 지지 이벤트
 */
export class ProposalSupportedEvent extends Struct({
  proposalId: Field,
  nullifier: Field,
  isSupport: Bool, // true: 지지, false: 반대
  timestamp: UInt64,
}) {}
