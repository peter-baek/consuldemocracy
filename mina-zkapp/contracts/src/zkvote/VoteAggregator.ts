import {
  Field,
  Struct,
  UInt64,
  Poseidon,
  SelfProof,
  ZkProgram,
  Provable,
} from 'o1js';

/**
 * ====================================================
 * VoteAggregator - Recursive Vote Aggregation
 * ====================================================
 *
 * 재귀 증명을 사용한 투표 집계
 *
 * 특징:
 * - 대규모 투표도 효율적으로 집계
 * - 중간 결과도 검증 가능
 * - 병렬 집계 가능
 *
 * ====================================================
 */

/**
 * 투표 집계 상태
 */
export class AggregationState extends Struct({
  pollId: Field,
  optionCounts: Provable.Array(UInt64, 10), // 최대 10개 옵션
  totalVotes: UInt64,
  nullifierRoot: Field, // 집계된 투표의 nullifier root
  lastProcessedIndex: Field,
}) {
  /**
   * 초기 상태 생성
   */
  static init(pollId: Field): AggregationState {
    return new AggregationState({
      pollId,
      optionCounts: Array(10).fill(UInt64.zero) as [UInt64, UInt64, UInt64, UInt64, UInt64, UInt64, UInt64, UInt64, UInt64, UInt64],
      totalVotes: UInt64.zero,
      nullifierRoot: Field(0),
      lastProcessedIndex: Field(0),
    });
  }

  /**
   * 상태 해시
   */
  hash(): Field {
    const countsHash = Poseidon.hash(this.optionCounts.map(c => c.value));
    return Poseidon.hash([
      this.pollId,
      countsHash,
      this.totalVotes.value,
      this.nullifierRoot,
      this.lastProcessedIndex,
    ]);
  }
}

/**
 * 단일 투표 정보 (집계용)
 */
export class VoteInput extends Struct({
  pollId: Field,
  optionId: Field,
  nullifier: Field,
}) {}

/**
 * 투표 집계 ZK Program
 *
 * 사용법:
 * 1. init() - 초기 상태 생성
 * 2. addVote() - 투표 하나씩 추가
 * 3. merge() - 두 집계 결과 병합
 */
export const VoteAggregatorProgram = ZkProgram({
  name: 'VoteAggregator',
  publicInput: Field, // pollId
  publicOutput: AggregationState,

  methods: {
    /**
     * 초기 상태 생성
     */
    init: {
      privateInputs: [],
      async method(pollId: Field): Promise<AggregationState> {
        return AggregationState.init(pollId);
      },
    },

    /**
     * 단일 투표 추가
     */
    addVote: {
      privateInputs: [SelfProof, VoteInput],
      async method(
        pollId: Field,
        previousProof: SelfProof<Field, AggregationState>,
        vote: VoteInput
      ): Promise<AggregationState> {
        // 이전 증명 검증
        previousProof.verify();

        // pollId 일치 확인
        const prevState = previousProof.publicOutput;
        prevState.pollId.assertEquals(pollId);
        vote.pollId.assertEquals(pollId);

        // 옵션 ID 유효성 (0-9)
        vote.optionId.assertLessThan(Field(10));

        // 새 카운트 계산
        const newCounts = [...prevState.optionCounts] as [UInt64, UInt64, UInt64, UInt64, UInt64, UInt64, UInt64, UInt64, UInt64, UInt64];

        // 해당 옵션 카운트 증가
        for (let i = 0; i < 10; i++) {
          const isSelectedOption = vote.optionId.equals(Field(i));
          newCounts[i] = Provable.if(
            isSelectedOption,
            prevState.optionCounts[i].add(1),
            prevState.optionCounts[i]
          );
        }

        // 새 nullifier root 계산 (간소화된 버전)
        const newNullifierRoot = Poseidon.hash([
          prevState.nullifierRoot,
          vote.nullifier,
        ]);

        return new AggregationState({
          pollId,
          optionCounts: newCounts,
          totalVotes: prevState.totalVotes.add(1),
          nullifierRoot: newNullifierRoot,
          lastProcessedIndex: prevState.lastProcessedIndex.add(1),
        });
      },
    },

    /**
     * 두 집계 결과 병합 (병렬 처리용)
     */
    merge: {
      privateInputs: [SelfProof, SelfProof],
      async method(
        pollId: Field,
        leftProof: SelfProof<Field, AggregationState>,
        rightProof: SelfProof<Field, AggregationState>
      ): Promise<AggregationState> {
        // 양쪽 증명 검증
        leftProof.verify();
        rightProof.verify();

        const leftState = leftProof.publicOutput;
        const rightState = rightProof.publicOutput;

        // pollId 일치 확인
        leftState.pollId.assertEquals(pollId);
        rightState.pollId.assertEquals(pollId);

        // 카운트 합산
        const mergedCounts = [] as UInt64[];
        for (let i = 0; i < 10; i++) {
          mergedCounts.push(leftState.optionCounts[i].add(rightState.optionCounts[i]));
        }

        // Nullifier roots 병합
        const mergedNullifierRoot = Poseidon.hash([
          leftState.nullifierRoot,
          rightState.nullifierRoot,
        ]);

        return new AggregationState({
          pollId,
          optionCounts: mergedCounts as [UInt64, UInt64, UInt64, UInt64, UInt64, UInt64, UInt64, UInt64, UInt64, UInt64],
          totalVotes: leftState.totalVotes.add(rightState.totalVotes),
          nullifierRoot: mergedNullifierRoot,
          lastProcessedIndex: leftState.lastProcessedIndex.add(rightState.lastProcessedIndex),
        });
      },
    },
  },
});

/**
 * 증명 클래스
 */
export class VoteAggregatorProof extends ZkProgram.Proof(VoteAggregatorProgram) {}

/**
 * 유틸리티: 여러 투표를 배치로 집계
 */
export async function aggregateVotes(
  pollId: Field,
  votes: VoteInput[]
): Promise<VoteAggregatorProof> {
  // 컴파일 (최초 1회)
  await VoteAggregatorProgram.compile();

  // 초기 상태
  let currentProof = await VoteAggregatorProgram.init(pollId);

  // 투표 하나씩 추가
  for (const vote of votes) {
    currentProof = await VoteAggregatorProgram.addVote(
      pollId,
      currentProof,
      vote
    );
  }

  return currentProof;
}

/**
 * 유틸리티: 병렬 집계 후 병합
 */
export async function parallelAggregateAndMerge(
  pollId: Field,
  votesBatches: VoteInput[][]
): Promise<VoteAggregatorProof> {
  await VoteAggregatorProgram.compile();

  // 각 배치 병렬 집계
  const batchProofs = await Promise.all(
    votesBatches.map(batch => aggregateVotes(pollId, batch))
  );

  // 결과 병합
  let mergedProof = batchProofs[0];
  for (let i = 1; i < batchProofs.length; i++) {
    mergedProof = await VoteAggregatorProgram.merge(
      pollId,
      mergedProof,
      batchProofs[i]
    );
  }

  return mergedProof;
}
