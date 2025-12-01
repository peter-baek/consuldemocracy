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
  BudgetWitness,
} from '../lib/merkle.js';

import {
  BudgetInvestment,
  BudgetPhase,
  BudgetVote,
} from '../lib/types.js';

import {
  BUDGET_TREE_HEIGHT,
  NULLIFIER_TREE_HEIGHT,
  STATUS,
} from '../lib/constants.js';

/**
 * ====================================================
 * zkBudget - Zero Knowledge Participatory Budget
 * ====================================================
 *
 * 참여형 예산 시스템
 *
 * 특징:
 * - 시민이 예산 투자 제안 가능
 * - 익명 투표로 예산 배분
 * - 여러 제안에 예산 배분 가능 (Approval Voting)
 * - 단계별 진행 (정보 → 제안 → 투표 → 결과)
 *
 * ====================================================
 */

/**
 * 예산 주기 설정
 */
export class BudgetCycleConfig extends Struct({
  cycleId: Field,
  totalBudget: UInt64,
  maxInvestmentAmount: UInt64,
  minInvestmentAmount: UInt64,
  informationPhaseEnd: UInt64,
  proposalPhaseEnd: UInt64,
  votingPhaseEnd: UInt64,
}) {}

/**
 * 투자 제안 생성 입력
 */
export class CreateInvestmentInput extends Struct({
  investmentId: Field,
  titleHash: Field,
  descriptionHash: Field,
  requestedAmount: UInt64,
  categoryId: Field,
  districtId: Field,
}) {}

/**
 * 예산 투표 입력 (여러 제안에 배분)
 */
export class BudgetVoteInput extends Struct({
  cycleId: Field,
  allocations: Field, // Merkle root of allocations
  totalAllocated: UInt64,
  voterSecret: Field,
  birthYear: Field,
  district: Field,
}) {
  computeNullifier(): Field {
    return Poseidon.hash([this.voterSecret, this.cycleId]);
  }

  computeVoterCommitment(): Field {
    return Poseidon.hash([this.voterSecret, this.birthYear, this.district]);
  }
}

/**
 * 개별 할당
 */
export class Allocation extends Struct({
  investmentId: Field,
  amount: UInt64,
}) {
  hash(): Field {
    return Poseidon.hash([this.investmentId, this.amount.value]);
  }
}

/**
 * 예산 주기 상태
 */
export class BudgetCycleState extends Struct({
  cycleId: Field,
  totalBudget: UInt64,
  allocatedBudget: UInt64,
  totalVoters: UInt64,
  currentPhase: Field, // 1: 정보, 2: 제안, 3: 투표, 4: 결과
  investmentsRoot: Field,
  votesRoot: Field,
}) {
  hash(): Field {
    return Poseidon.hash([
      this.cycleId,
      this.totalBudget.value,
      this.allocatedBudget.value,
      this.totalVoters.value,
      this.currentPhase,
      this.investmentsRoot,
    ]);
  }
}

/**
 * zkBudget 스마트 컨트랙트
 */
export class ZkBudget extends SmartContract {
  // ============================================
  // On-chain State
  // ============================================

  /** 투자 제안들의 Merkle Root */
  @state(Field) investmentsRoot = State<Field>();

  /** 투표 Nullifier Root */
  @state(Field) voteNullifierRoot = State<Field>();

  /** 현재 예산 주기 상태 해시 */
  @state(Field) cycleStateHash = State<Field>();

  /** zkID 컨트랙트 주소 */
  @state(PublicKey) zkIdAddress = State<PublicKey>();

  /** 총 예산 */
  @state(UInt64) totalBudget = State<UInt64>();

  /** 현재 단계 */
  @state(Field) currentPhase = State<Field>();

  /** 총 투자 제안 수 */
  @state(UInt64) totalInvestments = State<UInt64>();

  /** 컨트랙트 상태 */
  @state(Field) contractStatus = State<Field>();

  // ============================================
  // Events
  // ============================================

  events = {
    'cycle-started': BudgetCycleConfig,
    'investment-created': Field, // investmentId
    'vote-cast': Field, // nullifier
    'phase-changed': Field, // new phase
    'budget-finalized': Field, // cycleId
  };

  // ============================================
  // Initialization
  // ============================================

  @method async initializeContract(zkIdContractAddress: PublicKey) {
    const currentStatus = this.contractStatus.getAndRequireEquals();
    currentStatus.assertEquals(Field(0), 'Already initialized');

    const emptyRoot = new MerkleTree(BUDGET_TREE_HEIGHT).getRoot();
    this.investmentsRoot.set(emptyRoot);
    this.voteNullifierRoot.set(emptyRoot);
    this.cycleStateHash.set(Field(0));

    this.zkIdAddress.set(zkIdContractAddress);
    this.totalBudget.set(UInt64.zero);
    this.currentPhase.set(Field(0)); // No active cycle
    this.totalInvestments.set(UInt64.zero);
    this.contractStatus.set(STATUS.ACTIVE);
  }

  // ============================================
  // Budget Cycle Management
  // ============================================

  /**
   * 새 예산 주기 시작
   */
  @method async startBudgetCycle(config: BudgetCycleConfig) {
    const status = this.contractStatus.getAndRequireEquals();
    status.assertEquals(STATUS.ACTIVE);

    // 현재 활성 주기가 없어야 함
    const currentPhase = this.currentPhase.getAndRequireEquals();
    currentPhase.assertEquals(Field(0), 'Cycle already active');

    // 단계 시간 유효성 검증
    config.informationPhaseEnd.assertLessThan(config.proposalPhaseEnd);
    config.proposalPhaseEnd.assertLessThan(config.votingPhaseEnd);

    // 예산 설정
    this.totalBudget.set(config.totalBudget);

    // 정보 단계로 시작
    this.currentPhase.set(Field(1));

    // 주기 상태 초기화
    const cycleState = new BudgetCycleState({
      cycleId: config.cycleId,
      totalBudget: config.totalBudget,
      allocatedBudget: UInt64.zero,
      totalVoters: UInt64.zero,
      currentPhase: Field(1),
      investmentsRoot: new MerkleTree(BUDGET_TREE_HEIGHT).getRoot(),
      votesRoot: Field(0),
    });
    this.cycleStateHash.set(cycleState.hash());

    // 트리 초기화
    this.investmentsRoot.set(new MerkleTree(BUDGET_TREE_HEIGHT).getRoot());
    this.voteNullifierRoot.set(new MerkleTree(BUDGET_TREE_HEIGHT).getRoot());

    this.emitEvent('cycle-started', config);
  }

  /**
   * 다음 단계로 이동
   */
  @method async advancePhase() {
    const currentPhase = this.currentPhase.getAndRequireEquals();

    // 유효한 단계인지 확인 (1-3)
    currentPhase.assertGreaterThanOrEqual(Field(1));
    currentPhase.assertLessThan(Field(4));

    // 다음 단계로
    const nextPhase = currentPhase.add(1);
    this.currentPhase.set(nextPhase);

    this.emitEvent('phase-changed', nextPhase);
  }

  // ============================================
  // Investment Proposals
  // ============================================

  /**
   * 투자 제안 생성
   */
  @method async createInvestment(
    input: CreateInvestmentInput,
    // 저자 정보
    authorSecret: Field,
    authorBirthYear: Field,
    authorDistrict: Field,
    // 시민 자격 증명
    citizenWitness: CitizenWitness,
    citizenRegistryRoot: Field,
    storedVerificationLevel: Field,
    storedRegisteredAt: UInt64,
    storedExpiresAt: UInt64,
    // 투자 Merkle 증명
    investmentWitness: BudgetWitness
  ) {
    const status = this.contractStatus.getAndRequireEquals();
    status.assertEquals(STATUS.ACTIVE);

    // 제안 단계인지 확인
    const currentPhase = this.currentPhase.getAndRequireEquals();
    currentPhase.assertEquals(Field(2), 'Not in proposal phase');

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
      'Not a registered citizen'
    );

    currentTime.lessThan(storedExpiresAt).assertTrue('Citizenship expired');

    // ========================================
    // 투자 제안 생성
    // ========================================
    const newInvestment = new BudgetInvestment({
      id: input.investmentId,
      titleHash: input.titleHash,
      descriptionHash: input.descriptionHash,
      requestedAmount: input.requestedAmount,
      categoryId: input.categoryId,
      districtId: input.districtId,
      authorCommitment,
      voteCount: UInt64.zero,
      status: STATUS.ACTIVE,
      feasibilityScore: Field(0),
    });

    // Merkle Tree에 추가
    const investmentsRoot = this.investmentsRoot.getAndRequireEquals();
    investmentWitness.calculateRoot(Field(0)).assertEquals(
      investmentsRoot,
      'Invalid investment witness'
    );

    const newInvestmentsRoot = investmentWitness.calculateRoot(newInvestment.hash());
    this.investmentsRoot.set(newInvestmentsRoot);

    // 카운터 증가
    const totalInvestments = this.totalInvestments.getAndRequireEquals();
    this.totalInvestments.set(totalInvestments.add(1));

    this.emitEvent('investment-created', input.investmentId);
  }

  // ============================================
  // Budget Voting
  // ============================================

  /**
   * 예산 투표 (여러 제안에 배분)
   */
  @method async castBudgetVote(
    input: BudgetVoteInput,
    // 시민 자격 증명
    citizenWitness: CitizenWitness,
    citizenRegistryRoot: Field,
    storedVerificationLevel: Field,
    storedRegisteredAt: UInt64,
    storedExpiresAt: UInt64,
    // Nullifier 증명
    nullifierWitness: NullifierWitness
  ) {
    const status = this.contractStatus.getAndRequireEquals();
    status.assertEquals(STATUS.ACTIVE);

    // 투표 단계인지 확인
    const currentPhase = this.currentPhase.getAndRequireEquals();
    currentPhase.assertEquals(Field(3), 'Not in voting phase');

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
    // 중복 투표 방지
    // ========================================
    const nullifier = input.computeNullifier();

    const currentNullifierRoot = this.voteNullifierRoot.getAndRequireEquals();
    nullifierWitness.calculateRoot(Field(0)).assertEquals(
      currentNullifierRoot,
      'Already voted in this cycle'
    );

    const newNullifierRoot = nullifierWitness.calculateRoot(nullifier);
    this.voteNullifierRoot.set(newNullifierRoot);

    // ========================================
    // 투표 기록
    // ========================================
    // 실제 할당 내역은 allocations (Merkle root)에 포함
    // Off-chain에서 검증 및 집계

    this.emitEvent('vote-cast', nullifier);
  }

  // ============================================
  // Budget Finalization
  // ============================================

  /**
   * 예산 확정
   */
  @method async finalizeBudget(
    cycleId: Field,
    winningInvestmentsRoot: Field,
    totalAllocated: UInt64
    // TODO: 집계 증명 추가
  ) {
    const status = this.contractStatus.getAndRequireEquals();
    status.assertEquals(STATUS.ACTIVE);

    // 결과 단계로 이동
    const currentPhase = this.currentPhase.getAndRequireEquals();
    currentPhase.assertEquals(Field(3), 'Not in voting phase');

    this.currentPhase.set(Field(4)); // 결과 단계

    // 주기 종료
    this.emitEvent('budget-finalized', cycleId);
    this.emitEvent('phase-changed', Field(4));
  }

  /**
   * 예산 주기 완료 및 초기화
   */
  @method async completeCycle() {
    const currentPhase = this.currentPhase.getAndRequireEquals();
    currentPhase.assertEquals(Field(4), 'Cycle not finalized');

    // 초기화 (다음 주기 준비)
    this.currentPhase.set(Field(0));
    this.totalBudget.set(UInt64.zero);
    this.totalInvestments.set(UInt64.zero);

    // 트리 초기화
    const emptyRoot = new MerkleTree(BUDGET_TREE_HEIGHT).getRoot();
    this.investmentsRoot.set(emptyRoot);
    this.voteNullifierRoot.set(emptyRoot);
  }

  // ============================================
  // Feasibility Assessment
  // ============================================

  /**
   * 실현 가능성 점수 설정 (평가자)
   */
  @method async setFeasibilityScore(
    investmentId: Field,
    score: Field, // 0-100
    investmentWitness: BudgetWitness,
    currentInvestment: BudgetInvestment
    // TODO: 평가자 권한 확인
  ) {
    // 점수 범위 확인
    score.assertLessThanOrEqual(Field(100));

    // 현재 투자 확인
    const investmentsRoot = this.investmentsRoot.getAndRequireEquals();
    investmentWitness.calculateRoot(currentInvestment.hash()).assertEquals(investmentsRoot);

    // 업데이트된 투자
    const updatedInvestment = new BudgetInvestment({
      id: currentInvestment.id,
      titleHash: currentInvestment.titleHash,
      descriptionHash: currentInvestment.descriptionHash,
      requestedAmount: currentInvestment.requestedAmount,
      categoryId: currentInvestment.categoryId,
      districtId: currentInvestment.districtId,
      authorCommitment: currentInvestment.authorCommitment,
      voteCount: currentInvestment.voteCount,
      status: currentInvestment.status,
      feasibilityScore: score,
    });

    const newRoot = investmentWitness.calculateRoot(updatedInvestment.hash());
    this.investmentsRoot.set(newRoot);
  }
}
