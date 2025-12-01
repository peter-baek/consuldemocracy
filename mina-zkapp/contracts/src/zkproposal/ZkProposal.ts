import {
  SmartContract,
  State,
  state,
  method,
  Field,
  PublicKey,
  Poseidon,
  Bool,
  UInt64,
  Struct,
  Provable,
  MerkleTree,
} from 'o1js';

import {
  CitizenWitness,
  NullifierWitness,
  ProposalWitness,
} from '../lib/merkle.js';

import {
  Proposal,
  ProposalCreatedEvent,
  ProposalSupportedEvent,
} from '../lib/types.js';

import {
  PROPOSAL_TREE_HEIGHT,
  NULLIFIER_TREE_HEIGHT,
  STATUS,
  THRESHOLDS,
} from '../lib/constants.js';

/**
 * ====================================================
 * zkProposal - Zero Knowledge Proposal System
 * ====================================================
 *
 * 시민 제안 시스템
 *
 * 특징:
 * - 익명 제안 가능 (저자 commitment만 저장)
 * - 익명 지지/반대
 * - 임계값 도달 시 자동 상태 전환
 * - 마일스톤 추적
 *
 * ====================================================
 */

/**
 * 제안 생성 입력
 */
export class CreateProposalInput extends Struct({
  proposalId: Field,
  contentHash: Field, // IPFS hash
  categoryId: Field,
  duration: UInt64, // 제안 유효 기간
}) {}

/**
 * 제안 지지/반대 입력
 */
export class SupportProposalInput extends Struct({
  proposalId: Field,
  isSupport: Bool, // true: 지지, false: 반대
  voterSecret: Field,
  birthYear: Field,
  district: Field,
}) {
  computeNullifier(): Field {
    return Poseidon.hash([this.voterSecret, this.proposalId]);
  }

  computeVoterCommitment(): Field {
    return Poseidon.hash([this.voterSecret, this.birthYear, this.district]);
  }
}

/**
 * 마일스톤
 */
export class Milestone extends Struct({
  proposalId: Field,
  milestoneId: Field,
  titleHash: Field,
  descriptionHash: Field,
  completedAt: UInt64,
  status: Field,
}) {
  hash(): Field {
    return Poseidon.hash([
      this.proposalId,
      this.milestoneId,
      this.titleHash,
      this.status,
    ]);
  }
}

/**
 * zkProposal 스마트 컨트랙트
 */
export class ZkProposal extends SmartContract {
  // ============================================
  // On-chain State
  // ============================================

  /** 제안들의 Merkle Root */
  @state(Field) proposalsRoot = State<Field>();

  /** 지지/반대 Nullifier Root */
  @state(Field) supportNullifierRoot = State<Field>();

  /** zkID 컨트랙트 주소 */
  @state(PublicKey) zkIdAddress = State<PublicKey>();

  /** 총 제안 수 */
  @state(UInt64) totalProposals = State<UInt64>();

  /** 제안 통과 임계값 */
  @state(UInt64) supportThreshold = State<UInt64>();

  /** 컨트랙트 상태 */
  @state(Field) contractStatus = State<Field>();

  // ============================================
  // Events
  // ============================================

  events = {
    'proposal-created': ProposalCreatedEvent,
    'proposal-supported': ProposalSupportedEvent,
    'proposal-status-changed': Field,
    'milestone-added': Milestone,
  };

  // ============================================
  // Initialization
  // ============================================

  @method async initializeContract(
    zkIdContractAddress: PublicKey,
    supportThreshold: UInt64
  ) {
    const currentStatus = this.contractStatus.getAndRequireEquals();
    currentStatus.assertEquals(Field(0), 'Already initialized');

    const emptyRoot = new MerkleTree(PROPOSAL_TREE_HEIGHT).getRoot();
    this.proposalsRoot.set(emptyRoot);
    this.supportNullifierRoot.set(emptyRoot);

    this.zkIdAddress.set(zkIdContractAddress);
    this.supportThreshold.set(supportThreshold);
    this.totalProposals.set(UInt64.zero);
    this.contractStatus.set(STATUS.ACTIVE);
  }

  // ============================================
  // Proposal Creation
  // ============================================

  /**
   * 새 제안 생성
   *
   * 누구나 시민 자격이 있으면 제안 가능
   * 저자는 익명 (commitment만 저장)
   */
  @method async createProposal(
    input: CreateProposalInput,
    // 저자 정보 (익명화됨)
    authorSecret: Field,
    authorBirthYear: Field,
    authorDistrict: Field,
    // 시민 자격 증명
    citizenWitness: CitizenWitness,
    citizenRegistryRoot: Field,
    storedVerificationLevel: Field,
    storedRegisteredAt: UInt64,
    storedExpiresAt: UInt64,
    // 제안 Merkle 증명
    proposalWitness: ProposalWitness
  ) {
    const status = this.contractStatus.getAndRequireEquals();
    status.assertEquals(STATUS.ACTIVE);

    const currentTime = this.network.timestamp.getAndRequireEquals();

    // ========================================
    // 시민 자격 검증
    // ========================================
    const authorCommitment = Poseidon.hash([authorSecret, authorBirthYear, authorDistrict]);

    const citizenLeaf = Poseidon.hash([
      authorCommitment,
      storedVerificationLevel,
      storedRegisteredAt.value,
      storedExpiresAt.value,
    ]);

    citizenWitness.calculateRoot(citizenLeaf).assertEquals(
      citizenRegistryRoot,
      'Author not a registered citizen'
    );

    currentTime.lessThan(storedExpiresAt).assertTrue('Citizenship expired');

    // ========================================
    // 제안 생성
    // ========================================
    const expiresAt = currentTime.add(input.duration);

    const newProposal = new Proposal({
      id: input.proposalId,
      contentHash: input.contentHash,
      authorCommitment,
      supportCount: UInt64.zero,
      oppositionCount: UInt64.zero,
      createdAt: currentTime,
      expiresAt,
      status: STATUS.ACTIVE,
      categoryId: input.categoryId,
    });

    // Merkle Tree에 추가
    const proposalsRoot = this.proposalsRoot.getAndRequireEquals();
    proposalWitness.calculateRoot(Field(0)).assertEquals(
      proposalsRoot,
      'Invalid proposal witness'
    );

    const newProposalsRoot = proposalWitness.calculateRoot(newProposal.hash());
    this.proposalsRoot.set(newProposalsRoot);

    // 카운터 증가
    const totalProposals = this.totalProposals.getAndRequireEquals();
    this.totalProposals.set(totalProposals.add(1));

    // 이벤트 발행
    this.emitEvent('proposal-created', new ProposalCreatedEvent({
      proposalId: input.proposalId,
      contentHash: input.contentHash,
      authorCommitment,
      timestamp: currentTime,
    }));
  }

  // ============================================
  // Support / Opposition
  // ============================================

  /**
   * 제안 지지 또는 반대
   *
   * 익명으로 지지/반대 가능
   * 중복 방지 (nullifier)
   */
  @method async supportProposal(
    input: SupportProposalInput,
    // 시민 자격 증명
    citizenWitness: CitizenWitness,
    citizenRegistryRoot: Field,
    storedVerificationLevel: Field,
    storedRegisteredAt: UInt64,
    storedExpiresAt: UInt64,
    // Nullifier 증명
    nullifierWitness: NullifierWitness,
    // 제안 정보
    proposalWitness: ProposalWitness,
    currentProposal: Proposal
  ) {
    const status = this.contractStatus.getAndRequireEquals();
    status.assertEquals(STATUS.ACTIVE);

    const currentTime = this.network.timestamp.getAndRequireEquals();

    // ========================================
    // 시민 자격 검증
    // ========================================
    const voterCommitment = input.computeVoterCommitment();

    const citizenLeaf = Poseidon.hash([
      voterCommitment,
      storedVerificationLevel,
      storedRegisteredAt.value,
      storedExpiresAt.value,
    ]);

    citizenWitness.calculateRoot(citizenLeaf).assertEquals(
      citizenRegistryRoot,
      'Not a registered citizen'
    );

    currentTime.lessThan(storedExpiresAt).assertTrue('Citizenship expired');

    // ========================================
    // 제안 유효성 확인
    // ========================================
    const proposalsRoot = this.proposalsRoot.getAndRequireEquals();
    proposalWitness.calculateRoot(currentProposal.hash()).assertEquals(
      proposalsRoot,
      'Proposal not found'
    );

    // 제안이 활성 상태인지 확인
    currentProposal.status.assertEquals(STATUS.ACTIVE, 'Proposal not active');

    // 제안 만료 확인
    currentTime.lessThan(currentProposal.expiresAt).assertTrue('Proposal expired');

    // ========================================
    // 중복 지지 방지
    // ========================================
    const nullifier = input.computeNullifier();

    const currentNullifierRoot = this.supportNullifierRoot.getAndRequireEquals();
    nullifierWitness.calculateRoot(Field(0)).assertEquals(
      currentNullifierRoot,
      'Already supported/opposed this proposal'
    );

    const newNullifierRoot = nullifierWitness.calculateRoot(nullifier);
    this.supportNullifierRoot.set(newNullifierRoot);

    // ========================================
    // 지지/반대 카운트 업데이트
    // ========================================
    const newSupportCount = Provable.if(
      input.isSupport,
      currentProposal.supportCount.add(1),
      currentProposal.supportCount
    );

    const newOppositionCount = Provable.if(
      input.isSupport,
      currentProposal.oppositionCount,
      currentProposal.oppositionCount.add(1)
    );

    // 임계값 도달 확인
    const threshold = this.supportThreshold.getAndRequireEquals();
    const reachedThreshold = newSupportCount.greaterThanOrEqual(threshold);

    // 새 상태 결정
    const newStatus = Provable.if(
      reachedThreshold,
      STATUS.PASSED,
      STATUS.ACTIVE
    );

    // 업데이트된 제안
    const updatedProposal = new Proposal({
      id: currentProposal.id,
      contentHash: currentProposal.contentHash,
      authorCommitment: currentProposal.authorCommitment,
      supportCount: newSupportCount,
      oppositionCount: newOppositionCount,
      createdAt: currentProposal.createdAt,
      expiresAt: currentProposal.expiresAt,
      status: newStatus,
      categoryId: currentProposal.categoryId,
    });

    // Merkle Tree 업데이트
    const newProposalsRoot = proposalWitness.calculateRoot(updatedProposal.hash());
    this.proposalsRoot.set(newProposalsRoot);

    // 이벤트 발행
    this.emitEvent('proposal-supported', new ProposalSupportedEvent({
      proposalId: input.proposalId,
      nullifier,
      isSupport: input.isSupport,
      timestamp: currentTime,
    }));

    // 상태 변경 이벤트 (임계값 도달 시)
    Provable.if(
      reachedThreshold,
      Bool(true),
      Bool(false)
    ).assertTrue() && this.emitEvent('proposal-status-changed', input.proposalId);
  }

  // ============================================
  // Milestone Management
  // ============================================

  /**
   * 마일스톤 추가 (제안 저자만)
   */
  @method async addMilestone(
    proposalId: Field,
    milestone: Milestone,
    authorSecret: Field,
    authorBirthYear: Field,
    authorDistrict: Field,
    proposalWitness: ProposalWitness,
    currentProposal: Proposal
  ) {
    const currentTime = this.network.timestamp.getAndRequireEquals();

    // 저자 확인
    const authorCommitment = Poseidon.hash([authorSecret, authorBirthYear, authorDistrict]);
    authorCommitment.assertEquals(
      currentProposal.authorCommitment,
      'Only author can add milestones'
    );

    // 제안 확인
    const proposalsRoot = this.proposalsRoot.getAndRequireEquals();
    proposalWitness.calculateRoot(currentProposal.hash()).assertEquals(proposalsRoot);

    // 이벤트 발행
    this.emitEvent('milestone-added', milestone);
  }

  // ============================================
  // Proposal Lifecycle
  // ============================================

  /**
   * 만료된 제안 정리
   */
  @method async expireProposal(
    proposalId: Field,
    proposalWitness: ProposalWitness,
    currentProposal: Proposal
  ) {
    const currentTime = this.network.timestamp.getAndRequireEquals();

    // 만료 확인
    currentTime.greaterThanOrEqual(currentProposal.expiresAt).assertTrue('Not expired yet');

    // 상태 확인
    currentProposal.status.assertEquals(STATUS.ACTIVE, 'Already processed');

    // 통과 여부 결정
    const threshold = this.supportThreshold.getAndRequireEquals();
    const passed = currentProposal.supportCount.greaterThanOrEqual(threshold);

    const newStatus = Provable.if(passed, STATUS.PASSED, STATUS.REJECTED);

    // 업데이트
    const expiredProposal = new Proposal({
      id: currentProposal.id,
      contentHash: currentProposal.contentHash,
      authorCommitment: currentProposal.authorCommitment,
      supportCount: currentProposal.supportCount,
      oppositionCount: currentProposal.oppositionCount,
      createdAt: currentProposal.createdAt,
      expiresAt: currentProposal.expiresAt,
      status: newStatus,
      categoryId: currentProposal.categoryId,
    });

    const proposalsRoot = this.proposalsRoot.getAndRequireEquals();
    proposalWitness.calculateRoot(currentProposal.hash()).assertEquals(proposalsRoot);

    const newRoot = proposalWitness.calculateRoot(expiredProposal.hash());
    this.proposalsRoot.set(newRoot);

    this.emitEvent('proposal-status-changed', proposalId);
  }

  // ============================================
  // Admin Methods
  // ============================================

  /**
   * 임계값 업데이트
   */
  @method async updateThreshold(newThreshold: UInt64) {
    // TODO: 관리자 권한 확인
    this.supportThreshold.set(newThreshold);
  }
}
