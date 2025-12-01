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
  UInt32,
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
  STATUS,
} from '../lib/constants.js';

/**
 * ====================================================
 * zkLegislation - Zero Knowledge Collaborative Legislation
 * ====================================================
 *
 * 협력적 입법 시스템
 *
 * 특징:
 * - 법안 초안 버전 관리
 * - 익명 주석 및 수정 제안
 * - 단계별 투표
 * - 최종 승인 프로세스
 *
 * ====================================================
 */

/**
 * 입법 프로세스 단계
 */
export const LEGISLATION_PHASE = {
  DRAFT: Field(1),        // 초안 작성
  ANNOTATION: Field(2),   // 주석 수집
  DEBATE: Field(3),       // 토론
  VOTING: Field(4),       // 투표
  APPROVED: Field(5),     // 승인됨
  REJECTED: Field(6),     // 거부됨
} as const;

/**
 * 법안 초안 버전
 */
export class DraftVersion extends Struct({
  processId: Field,
  versionNumber: UInt32,
  contentHash: Field, // IPFS hash of draft content
  authorCommitment: Field,
  createdAt: UInt64,
  annotationsRoot: Field, // 주석들의 Merkle root
}) {
  hash(): Field {
    return Poseidon.hash([
      this.processId,
      this.versionNumber.value,
      this.contentHash,
      this.authorCommitment,
      this.annotationsRoot,
    ]);
  }
}

/**
 * 주석 (Annotation)
 */
export class Annotation extends Struct({
  annotationId: Field,
  draftVersionHash: Field,
  rangeStart: UInt32, // 텍스트 범위 시작
  rangeEnd: UInt32,   // 텍스트 범위 끝
  contentHash: Field, // 주석 내용 해시
  authorCommitment: Field,
  createdAt: UInt64,
  supportCount: UInt64,
}) {
  hash(): Field {
    return Poseidon.hash([
      this.annotationId,
      this.draftVersionHash,
      this.rangeStart.value,
      this.rangeEnd.value,
      this.contentHash,
      this.authorCommitment,
    ]);
  }
}

/**
 * 입법 프로세스
 */
export class LegislationProcess extends Struct({
  processId: Field,
  titleHash: Field,
  summaryHash: Field,
  currentDraftRoot: Field, // 현재 초안의 Merkle root
  currentVersion: UInt32,
  phase: Field,
  createdAt: UInt64,
  phaseDeadline: UInt64,
  totalAnnotations: UInt64,
  supportCount: UInt64,
  oppositionCount: UInt64,
}) {
  hash(): Field {
    return Poseidon.hash([
      this.processId,
      this.titleHash,
      this.currentDraftRoot,
      this.currentVersion.value,
      this.phase,
      this.supportCount.value,
      this.oppositionCount.value,
    ]);
  }
}

/**
 * 프로세스 생성 입력
 */
export class CreateProcessInput extends Struct({
  processId: Field,
  titleHash: Field,
  summaryHash: Field,
  initialDraftHash: Field,
  phaseDuration: UInt64,
}) {}

/**
 * 주석 생성 입력
 */
export class CreateAnnotationInput extends Struct({
  processId: Field,
  annotationId: Field,
  rangeStart: UInt32,
  rangeEnd: UInt32,
  contentHash: Field,
}) {}

/**
 * zkLegislation 스마트 컨트랙트
 */
export class ZkLegislation extends SmartContract {
  // ============================================
  // On-chain State
  // ============================================

  /** 입법 프로세스들의 Merkle Root */
  @state(Field) processesRoot = State<Field>();

  /** 주석 Nullifier Root (중복 방지) */
  @state(Field) annotationNullifierRoot = State<Field>();

  /** 투표 Nullifier Root */
  @state(Field) voteNullifierRoot = State<Field>();

  /** zkID 컨트랙트 주소 */
  @state(PublicKey) zkIdAddress = State<PublicKey>();

  /** 총 프로세스 수 */
  @state(UInt64) totalProcesses = State<UInt64>();

  /** 승인 임계값 (%) */
  @state(Field) approvalThreshold = State<Field>();

  /** 컨트랙트 상태 */
  @state(Field) contractStatus = State<Field>();

  // ============================================
  // Events
  // ============================================

  events = {
    'process-created': Field,
    'draft-updated': Field,
    'annotation-added': Field,
    'phase-advanced': Field,
    'vote-cast': Field,
    'process-finalized': Field,
  };

  // ============================================
  // Initialization
  // ============================================

  @method async initializeContract(
    zkIdContractAddress: PublicKey,
    approvalThreshold: Field // 50-100%
  ) {
    const currentStatus = this.contractStatus.getAndRequireEquals();
    currentStatus.assertEquals(Field(0), 'Already initialized');

    // 임계값 유효성 확인 (50-100)
    approvalThreshold.assertGreaterThanOrEqual(Field(50));
    approvalThreshold.assertLessThanOrEqual(Field(100));

    const emptyRoot = new MerkleTree(16).getRoot();
    this.processesRoot.set(emptyRoot);
    this.annotationNullifierRoot.set(emptyRoot);
    this.voteNullifierRoot.set(emptyRoot);

    this.zkIdAddress.set(zkIdContractAddress);
    this.approvalThreshold.set(approvalThreshold);
    this.totalProcesses.set(UInt64.zero);
    this.contractStatus.set(STATUS.ACTIVE);
  }

  // ============================================
  // Process Management
  // ============================================

  /**
   * 새 입법 프로세스 생성
   */
  @method async createProcess(
    input: CreateProcessInput,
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
    // 프로세스 Merkle 증명
    processWitness: ProposalWitness
  ) {
    const status = this.contractStatus.getAndRequireEquals();
    status.assertEquals(STATUS.ACTIVE);

    const currentTime = this.network.timestamp.getAndRequireEquals();

    // 시민 자격 검증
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

    // 새 프로세스 생성
    const newProcess = new LegislationProcess({
      processId: input.processId,
      titleHash: input.titleHash,
      summaryHash: input.summaryHash,
      currentDraftRoot: input.initialDraftHash,
      currentVersion: UInt32.from(1),
      phase: LEGISLATION_PHASE.DRAFT,
      createdAt: currentTime,
      phaseDeadline: currentTime.add(input.phaseDuration),
      totalAnnotations: UInt64.zero,
      supportCount: UInt64.zero,
      oppositionCount: UInt64.zero,
    });

    // Merkle Tree에 추가
    const processesRoot = this.processesRoot.getAndRequireEquals();
    processWitness.calculateRoot(Field(0)).assertEquals(processesRoot);

    const newRoot = processWitness.calculateRoot(newProcess.hash());
    this.processesRoot.set(newRoot);

    // 카운터 증가
    const totalProcesses = this.totalProcesses.getAndRequireEquals();
    this.totalProcesses.set(totalProcesses.add(1));

    this.emitEvent('process-created', input.processId);
  }

  // ============================================
  // Draft Management
  // ============================================

  /**
   * 초안 업데이트 (새 버전)
   */
  @method async updateDraft(
    processId: Field,
    newDraftHash: Field,
    authorSecret: Field,
    authorBirthYear: Field,
    authorDistrict: Field,
    processWitness: ProposalWitness,
    currentProcess: LegislationProcess
  ) {
    // 초안 단계인지 확인
    currentProcess.phase.assertEquals(LEGISLATION_PHASE.DRAFT);

    // 프로세스 확인
    const processesRoot = this.processesRoot.getAndRequireEquals();
    processWitness.calculateRoot(currentProcess.hash()).assertEquals(processesRoot);

    // 버전 증가 및 업데이트
    const updatedProcess = new LegislationProcess({
      processId: currentProcess.processId,
      titleHash: currentProcess.titleHash,
      summaryHash: currentProcess.summaryHash,
      currentDraftRoot: newDraftHash,
      currentVersion: currentProcess.currentVersion.add(1),
      phase: currentProcess.phase,
      createdAt: currentProcess.createdAt,
      phaseDeadline: currentProcess.phaseDeadline,
      totalAnnotations: currentProcess.totalAnnotations,
      supportCount: currentProcess.supportCount,
      oppositionCount: currentProcess.oppositionCount,
    });

    const newRoot = processWitness.calculateRoot(updatedProcess.hash());
    this.processesRoot.set(newRoot);

    this.emitEvent('draft-updated', processId);
  }

  // ============================================
  // Annotation System
  // ============================================

  /**
   * 주석 추가
   */
  @method async addAnnotation(
    input: CreateAnnotationInput,
    authorSecret: Field,
    authorBirthYear: Field,
    authorDistrict: Field,
    citizenWitness: CitizenWitness,
    citizenRegistryRoot: Field,
    storedVerificationLevel: Field,
    storedRegisteredAt: UInt64,
    storedExpiresAt: UInt64,
    nullifierWitness: NullifierWitness,
    processWitness: ProposalWitness,
    currentProcess: LegislationProcess
  ) {
    const status = this.contractStatus.getAndRequireEquals();
    status.assertEquals(STATUS.ACTIVE);

    const currentTime = this.network.timestamp.getAndRequireEquals();

    // 주석 단계인지 확인
    currentProcess.phase.assertEquals(LEGISLATION_PHASE.ANNOTATION);

    // 시민 자격 검증
    const authorCommitment = Poseidon.hash([authorSecret, authorBirthYear, authorDistrict]);

    const citizenLeaf = Poseidon.hash([
      authorCommitment,
      storedVerificationLevel,
      storedRegisteredAt.value,
      storedExpiresAt.value,
    ]);

    citizenWitness.calculateRoot(citizenLeaf).assertEquals(citizenRegistryRoot);
    currentTime.lessThan(storedExpiresAt).assertTrue();

    // Nullifier (중복 주석 방지 - 같은 범위에 같은 사람이 주석 불가)
    const nullifier = Poseidon.hash([
      authorSecret,
      input.processId,
      input.rangeStart.value,
      input.rangeEnd.value,
    ]);

    const currentNullifierRoot = this.annotationNullifierRoot.getAndRequireEquals();
    nullifierWitness.calculateRoot(Field(0)).assertEquals(currentNullifierRoot);

    const newNullifierRoot = nullifierWitness.calculateRoot(nullifier);
    this.annotationNullifierRoot.set(newNullifierRoot);

    this.emitEvent('annotation-added', input.annotationId);
  }

  // ============================================
  // Phase Advancement
  // ============================================

  /**
   * 다음 단계로 이동
   */
  @method async advancePhase(
    processId: Field,
    processWitness: ProposalWitness,
    currentProcess: LegislationProcess
  ) {
    // 현재 프로세스 확인
    const processesRoot = this.processesRoot.getAndRequireEquals();
    processWitness.calculateRoot(currentProcess.hash()).assertEquals(processesRoot);

    // 다음 단계 계산
    const currentPhase = currentProcess.phase;
    const nextPhase = Provable.if(
      currentPhase.equals(LEGISLATION_PHASE.DRAFT),
      LEGISLATION_PHASE.ANNOTATION,
      Provable.if(
        currentPhase.equals(LEGISLATION_PHASE.ANNOTATION),
        LEGISLATION_PHASE.DEBATE,
        Provable.if(
          currentPhase.equals(LEGISLATION_PHASE.DEBATE),
          LEGISLATION_PHASE.VOTING,
          currentPhase // 투표 이후는 finalize에서 처리
        )
      )
    );

    const currentTime = this.network.timestamp.getAndRequireEquals();

    // 업데이트된 프로세스
    const updatedProcess = new LegislationProcess({
      processId: currentProcess.processId,
      titleHash: currentProcess.titleHash,
      summaryHash: currentProcess.summaryHash,
      currentDraftRoot: currentProcess.currentDraftRoot,
      currentVersion: currentProcess.currentVersion,
      phase: nextPhase,
      createdAt: currentProcess.createdAt,
      phaseDeadline: currentTime.add(UInt64.from(7 * 24 * 60 * 60 * 1000)), // 7일
      totalAnnotations: currentProcess.totalAnnotations,
      supportCount: currentProcess.supportCount,
      oppositionCount: currentProcess.oppositionCount,
    });

    const newRoot = processWitness.calculateRoot(updatedProcess.hash());
    this.processesRoot.set(newRoot);

    this.emitEvent('phase-advanced', processId);
  }

  // ============================================
  // Voting
  // ============================================

  /**
   * 법안 투표
   */
  @method async castVote(
    processId: Field,
    isSupport: Bool,
    voterSecret: Field,
    birthYear: Field,
    district: Field,
    citizenWitness: CitizenWitness,
    citizenRegistryRoot: Field,
    storedVerificationLevel: Field,
    storedRegisteredAt: UInt64,
    storedExpiresAt: UInt64,
    nullifierWitness: NullifierWitness,
    processWitness: ProposalWitness,
    currentProcess: LegislationProcess
  ) {
    const status = this.contractStatus.getAndRequireEquals();
    status.assertEquals(STATUS.ACTIVE);

    const currentTime = this.network.timestamp.getAndRequireEquals();

    // 투표 단계인지 확인
    currentProcess.phase.assertEquals(LEGISLATION_PHASE.VOTING);

    // 시민 자격 검증
    const voterCommitment = Poseidon.hash([voterSecret, birthYear, district]);

    const citizenLeaf = Poseidon.hash([
      voterCommitment,
      storedVerificationLevel,
      storedRegisteredAt.value,
      storedExpiresAt.value,
    ]);

    citizenWitness.calculateRoot(citizenLeaf).assertEquals(citizenRegistryRoot);
    currentTime.lessThan(storedExpiresAt).assertTrue();

    // Nullifier (중복 투표 방지)
    const nullifier = Poseidon.hash([voterSecret, processId]);

    const currentNullifierRoot = this.voteNullifierRoot.getAndRequireEquals();
    nullifierWitness.calculateRoot(Field(0)).assertEquals(currentNullifierRoot);

    const newNullifierRoot = nullifierWitness.calculateRoot(nullifier);
    this.voteNullifierRoot.set(newNullifierRoot);

    // 투표 카운트 업데이트
    const processesRoot = this.processesRoot.getAndRequireEquals();
    processWitness.calculateRoot(currentProcess.hash()).assertEquals(processesRoot);

    const newSupportCount = Provable.if(
      isSupport,
      currentProcess.supportCount.add(1),
      currentProcess.supportCount
    );

    const newOppositionCount = Provable.if(
      isSupport,
      currentProcess.oppositionCount,
      currentProcess.oppositionCount.add(1)
    );

    const updatedProcess = new LegislationProcess({
      processId: currentProcess.processId,
      titleHash: currentProcess.titleHash,
      summaryHash: currentProcess.summaryHash,
      currentDraftRoot: currentProcess.currentDraftRoot,
      currentVersion: currentProcess.currentVersion,
      phase: currentProcess.phase,
      createdAt: currentProcess.createdAt,
      phaseDeadline: currentProcess.phaseDeadline,
      totalAnnotations: currentProcess.totalAnnotations,
      supportCount: newSupportCount,
      oppositionCount: newOppositionCount,
    });

    const newRoot = processWitness.calculateRoot(updatedProcess.hash());
    this.processesRoot.set(newRoot);

    this.emitEvent('vote-cast', nullifier);
  }

  // ============================================
  // Finalization
  // ============================================

  /**
   * 프로세스 확정
   */
  @method async finalizeProcess(
    processId: Field,
    processWitness: ProposalWitness,
    currentProcess: LegislationProcess
  ) {
    // 투표 단계인지 확인
    currentProcess.phase.assertEquals(LEGISLATION_PHASE.VOTING);

    const processesRoot = this.processesRoot.getAndRequireEquals();
    processWitness.calculateRoot(currentProcess.hash()).assertEquals(processesRoot);

    // 승인 여부 계산
    const totalVotes = currentProcess.supportCount.add(currentProcess.oppositionCount);
    const threshold = this.approvalThreshold.getAndRequireEquals();

    // 찬성률 계산 (정수 연산)
    // supportCount * 100 >= totalVotes * threshold
    const supportPercent = currentProcess.supportCount.value.mul(Field(100));
    const requiredPercent = totalVotes.value.mul(threshold);

    const isApproved = supportPercent.greaterThanOrEqual(requiredPercent);

    const finalPhase = Provable.if(
      isApproved,
      LEGISLATION_PHASE.APPROVED,
      LEGISLATION_PHASE.REJECTED
    );

    const finalizedProcess = new LegislationProcess({
      processId: currentProcess.processId,
      titleHash: currentProcess.titleHash,
      summaryHash: currentProcess.summaryHash,
      currentDraftRoot: currentProcess.currentDraftRoot,
      currentVersion: currentProcess.currentVersion,
      phase: finalPhase,
      createdAt: currentProcess.createdAt,
      phaseDeadline: currentProcess.phaseDeadline,
      totalAnnotations: currentProcess.totalAnnotations,
      supportCount: currentProcess.supportCount,
      oppositionCount: currentProcess.oppositionCount,
    });

    const newRoot = processWitness.calculateRoot(finalizedProcess.hash());
    this.processesRoot.set(newRoot);

    this.emitEvent('process-finalized', processId);
  }
}
