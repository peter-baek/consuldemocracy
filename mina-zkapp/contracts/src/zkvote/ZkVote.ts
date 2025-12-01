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
  Signature,
  Struct,
  Provable,
  MerkleTree,
} from 'o1js';

import {
  CitizenWitness,
  NullifierWitness,
  VoteWitness,
} from '../lib/merkle.js';

import {
  Poll,
  PollOption,
  VoteRecord,
  VoteCastEvent,
  PollCreatedEvent,
} from '../lib/types.js';

import {
  VOTE_TREE_HEIGHT,
  NULLIFIER_TREE_HEIGHT,
  STATUS,
  VOTE_TYPE,
} from '../lib/constants.js';

/**
 * ====================================================
 * zkVote - Zero Knowledge Voting System
 * ====================================================
 *
 * 완전 익명 투표 시스템
 *
 * 특징:
 * - 투표자의 신원 완전 익명
 * - 중복 투표 방지 (Nullifier)
 * - 투표 결과는 검증 가능
 * - 재귀 증명으로 대규모 집계 가능
 *
 * ====================================================
 */

/**
 * 투표 생성 입력
 */
export class CreatePollInput extends Struct({
  pollId: Field,
  titleHash: Field,
  descriptionHash: Field,
  optionsRoot: Field,
  eligibleVotersRoot: Field,
  voteType: Field,
  startTime: UInt64,
  endTime: UInt64,
}) {}

/**
 * 투표 제출 입력
 */
export class CastVoteInput extends Struct({
  pollId: Field,
  optionId: Field,
  voterSecret: Field,
  birthYear: Field,
  district: Field,
}) {
  /**
   * Nullifier 계산 (중복 투표 방지용 고유 식별자)
   */
  computeNullifier(): Field {
    return Poseidon.hash([this.voterSecret, this.pollId]);
  }

  /**
   * 투표자 commitment 계산
   */
  computeVoterCommitment(): Field {
    return Poseidon.hash([this.voterSecret, this.birthYear, this.district]);
  }
}

/**
 * 투표 집계 결과
 */
export class VoteTally extends Struct({
  pollId: Field,
  optionId: Field,
  count: UInt64,
}) {
  hash(): Field {
    return Poseidon.hash([this.pollId, this.optionId, this.count.value]);
  }
}

/**
 * zkVote 스마트 컨트랙트
 */
export class ZkVote extends SmartContract {
  // ============================================
  // On-chain State
  // ============================================

  /** 모든 투표의 상태 Merkle Root */
  @state(Field) pollsRoot = State<Field>();

  /** 전역 Nullifier Root (중복 투표 방지) */
  @state(Field) nullifierRoot = State<Field>();

  /** zkID 컨트랙트 주소 */
  @state(PublicKey) zkIdAddress = State<PublicKey>();

  /** 총 투표 수 */
  @state(UInt64) totalPolls = State<UInt64>();

  /** 총 투표 참여 수 */
  @state(UInt64) totalVotesCast = State<UInt64>();

  /** 컨트랙트 상태 */
  @state(Field) contractStatus = State<Field>();

  // ============================================
  // Events
  // ============================================

  events = {
    'poll-created': PollCreatedEvent,
    'vote-cast': VoteCastEvent,
    'poll-closed': Field,
    'results-finalized': Field,
  };

  // ============================================
  // Initialization
  // ============================================

  /**
   * 컨트랙트 초기화
   */
  @method async initializeContract(zkIdContractAddress: PublicKey) {
    const currentStatus = this.contractStatus.getAndRequireEquals();
    currentStatus.assertEquals(Field(0), 'Already initialized');

    // 빈 트리 루트 설정
    const emptyRoot = new MerkleTree(VOTE_TREE_HEIGHT).getRoot();
    this.pollsRoot.set(emptyRoot);
    this.nullifierRoot.set(emptyRoot);

    // zkID 컨트랙트 연결
    this.zkIdAddress.set(zkIdContractAddress);

    // 초기 카운터
    this.totalPolls.set(UInt64.zero);
    this.totalVotesCast.set(UInt64.zero);

    // 활성화
    this.contractStatus.set(STATUS.ACTIVE);
  }

  // ============================================
  // Poll Management
  // ============================================

  /**
   * 새 투표 생성
   */
  @method async createPoll(
    input: CreatePollInput,
    creatorSecret: Field,
    creatorBirthYear: Field,
    creatorDistrict: Field,
    creatorCitizenWitness: CitizenWitness,
    storedVerificationLevel: Field,
    storedRegisteredAt: UInt64,
    storedExpiresAt: UInt64,
    pollWitness: VoteWitness
  ) {
    // 컨트랙트 활성 확인
    const status = this.contractStatus.getAndRequireEquals();
    status.assertEquals(STATUS.ACTIVE);

    // 시작 시간이 현재보다 미래인지 확인
    const currentTime = this.network.timestamp.getAndRequireEquals();
    input.startTime.greaterThanOrEqual(currentTime).assertTrue('Start time must be in future');

    // 종료 시간이 시작 시간보다 뒤인지 확인
    input.endTime.greaterThan(input.startTime).assertTrue('End time must be after start');

    // 투표 유형 유효성 확인
    const validVoteType = input.voteType.lessThanOrEqual(Field(4));
    validVoteType.assertTrue('Invalid vote type');

    // 생성자 commitment 계산
    const creatorCommitment = Poseidon.hash([creatorSecret, creatorBirthYear, creatorDistrict]);

    // 새 투표 구성
    const newPoll = new Poll({
      id: input.pollId,
      titleHash: input.titleHash,
      descriptionHash: input.descriptionHash,
      creatorCommitment,
      optionsRoot: input.optionsRoot,
      eligibleVotersRoot: input.eligibleVotersRoot,
      nullifierRoot: Field(0), // 아직 투표 없음
      voteType: input.voteType,
      startTime: input.startTime,
      endTime: input.endTime,
      totalVotes: UInt64.zero,
      status: STATUS.ACTIVE,
    });

    // 투표 Merkle Tree에 추가
    const pollsRoot = this.pollsRoot.getAndRequireEquals();
    pollWitness.calculateRoot(Field(0)).assertEquals(pollsRoot, 'Invalid poll witness');

    const newPollsRoot = pollWitness.calculateRoot(newPoll.hash());
    this.pollsRoot.set(newPollsRoot);

    // 카운터 증가
    const totalPolls = this.totalPolls.getAndRequireEquals();
    this.totalPolls.set(totalPolls.add(1));

    // 이벤트 발행
    this.emitEvent('poll-created', new PollCreatedEvent({
      pollId: input.pollId,
      titleHash: input.titleHash,
      startTime: input.startTime,
      endTime: input.endTime,
    }));
  }

  // ============================================
  // Anonymous Voting
  // ============================================

  /**
   * 익명 투표
   *
   * 핵심 원리:
   * 1. 투표자는 자신의 secret으로 commitment 계산
   * 2. commitment가 유권자 목록에 있는지 증명
   * 3. Nullifier를 계산하여 중복 방지
   * 4. 투표 내용은 기록되지만 투표자 신원은 알 수 없음
   */
  @method async castVote(
    input: CastVoteInput,
    // 시민 자격 증명
    citizenWitness: CitizenWitness,
    citizenRegistryRoot: Field,
    storedVerificationLevel: Field,
    storedRegisteredAt: UInt64,
    storedExpiresAt: UInt64,
    // 투표 자격 증명
    eligibleVotersWitness: VoteWitness,
    pollEligibleVotersRoot: Field,
    // Nullifier 증명
    nullifierWitness: NullifierWitness,
    // 투표 정보
    pollWitness: VoteWitness,
    currentPollHash: Field
  ) {
    // 컨트랙트 활성 확인
    const status = this.contractStatus.getAndRequireEquals();
    status.assertEquals(STATUS.ACTIVE);

    const currentTime = this.network.timestamp.getAndRequireEquals();

    // ========================================
    // 1. 투표자 자격 증명 (zkID 연동)
    // ========================================

    // 투표자 commitment 계산
    const voterCommitment = input.computeVoterCommitment();

    // 시민 리프 재구성
    const citizenLeaf = Poseidon.hash([
      voterCommitment,
      storedVerificationLevel,
      storedRegisteredAt.value,
      storedExpiresAt.value,
    ]);

    // 시민 레지스트리에 존재 확인
    citizenWitness.calculateRoot(citizenLeaf).assertEquals(
      citizenRegistryRoot,
      'Voter not found in citizen registry'
    );

    // 시민권 만료 확인
    currentTime.lessThan(storedExpiresAt).assertTrue('Citizenship expired');

    // ========================================
    // 2. 투표 자격 확인 (해당 투표의 유권자 목록)
    // ========================================

    // 유권자 목록에 포함되어 있는지 확인
    eligibleVotersWitness.calculateRoot(voterCommitment).assertEquals(
      pollEligibleVotersRoot,
      'Not eligible to vote in this poll'
    );

    // ========================================
    // 3. 중복 투표 방지 (Nullifier)
    // ========================================

    const nullifier = input.computeNullifier();

    // Nullifier가 사용되지 않았는지 확인
    const currentNullifierRoot = this.nullifierRoot.getAndRequireEquals();
    nullifierWitness.calculateRoot(Field(0)).assertEquals(
      currentNullifierRoot,
      'Already voted (nullifier exists)'
    );

    // Nullifier 등록
    const newNullifierRoot = nullifierWitness.calculateRoot(nullifier);
    this.nullifierRoot.set(newNullifierRoot);

    // ========================================
    // 4. 투표 기록
    // ========================================

    // 옵션 ID 유효성은 off-chain에서 검증
    // (옵션 목록이 Merkle Tree로 저장되어 있으므로)

    // 총 투표 수 증가
    const totalVotes = this.totalVotesCast.getAndRequireEquals();
    this.totalVotesCast.set(totalVotes.add(1));

    // 이벤트 발행 (off-chain 집계용)
    this.emitEvent('vote-cast', new VoteCastEvent({
      pollId: input.pollId,
      optionId: input.optionId,
      nullifier, // 익명이지만 고유
      timestamp: currentTime,
    }));
  }

  /**
   * 다중 선택 투표 (여러 옵션 선택 가능)
   */
  @method async castMultipleChoiceVote(
    pollId: Field,
    selectedOptions: Field, // 비트마스크로 인코딩된 선택
    voterSecret: Field,
    birthYear: Field,
    district: Field,
    // ... 나머지 증명들
    citizenWitness: CitizenWitness,
    citizenRegistryRoot: Field,
    storedVerificationLevel: Field,
    storedRegisteredAt: UInt64,
    storedExpiresAt: UInt64,
    nullifierWitness: NullifierWitness
  ) {
    const status = this.contractStatus.getAndRequireEquals();
    status.assertEquals(STATUS.ACTIVE);

    const currentTime = this.network.timestamp.getAndRequireEquals();

    // 투표자 commitment 계산
    const voterCommitment = Poseidon.hash([voterSecret, birthYear, district]);

    // 시민 리프
    const citizenLeaf = Poseidon.hash([
      voterCommitment,
      storedVerificationLevel,
      storedRegisteredAt.value,
      storedExpiresAt.value,
    ]);

    // 시민 검증
    citizenWitness.calculateRoot(citizenLeaf).assertEquals(citizenRegistryRoot);
    currentTime.lessThan(storedExpiresAt).assertTrue();

    // Nullifier 확인 및 등록
    const nullifier = Poseidon.hash([voterSecret, pollId]);
    const currentNullifierRoot = this.nullifierRoot.getAndRequireEquals();
    nullifierWitness.calculateRoot(Field(0)).assertEquals(currentNullifierRoot);

    const newNullifierRoot = nullifierWitness.calculateRoot(nullifier);
    this.nullifierRoot.set(newNullifierRoot);

    // 카운터
    const totalVotes = this.totalVotesCast.getAndRequireEquals();
    this.totalVotesCast.set(totalVotes.add(1));

    // 이벤트 (다중 선택은 selectedOptions 필드에 인코딩)
    this.emitEvent('vote-cast', new VoteCastEvent({
      pollId,
      optionId: selectedOptions, // 비트마스크
      nullifier,
      timestamp: currentTime,
    }));
  }

  // ============================================
  // Poll Lifecycle
  // ============================================

  /**
   * 투표 종료
   */
  @method async closePoll(
    pollId: Field,
    pollWitness: VoteWitness,
    currentPollHash: Field
  ) {
    const currentTime = this.network.timestamp.getAndRequireEquals();

    // TODO: 종료 시간 확인 또는 관리자 권한 확인

    // 이벤트 발행
    this.emitEvent('poll-closed', pollId);
  }

  /**
   * 결과 확정 (재귀 증명으로 집계된 결과)
   */
  @method async finalizeResults(
    pollId: Field,
    resultsRoot: Field, // 집계된 결과의 Merkle Root
    totalVotes: UInt64,
    // TODO: 재귀 증명 검증
  ) {
    // 결과 확정 이벤트
    this.emitEvent('results-finalized', pollId);
  }

  // ============================================
  // View Methods (읽기 전용)
  // ============================================

  /**
   * 투표 참여 확인 (본인만 확인 가능)
   */
  @method.returns(Bool)
  async hasVoted(
    pollId: Field,
    voterSecret: Field,
    nullifierWitness: NullifierWitness
  ): Promise<Bool> {
    const nullifier = Poseidon.hash([voterSecret, pollId]);
    const currentNullifierRoot = this.nullifierRoot.getAndRequireEquals();

    // Nullifier가 존재하면 투표한 것
    const computedRoot = nullifierWitness.calculateRoot(nullifier);
    return computedRoot.equals(currentNullifierRoot);
  }
}
