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
  Signature,
  Struct,
  Provable,
  MerkleTree,
} from 'o1js';

import {
  CitizenWitness,
  NullifierWitness,
} from '../lib/merkle.js';

import {
  CitizenCredential,
  CitizenRegisteredEvent,
} from '../lib/types.js';

import {
  CITIZEN_TREE_HEIGHT,
  VERIFICATION_LEVEL,
  STATUS,
} from '../lib/constants.js';

/**
 * ====================================================
 * zkID - Zero Knowledge Identity System
 * ====================================================
 *
 * 영지식 증명 기반 시민 신원 시스템
 *
 * 특징:
 * - 실제 개인정보를 저장하지 않음 (commitment만 저장)
 * - 나이, 거주지 등을 공개하지 않고 자격 증명 가능
 * - Oracle을 통한 초기 신원 확인 후 self-sovereign identity
 * - 중복 등록 방지
 *
 * ====================================================
 */

/**
 * Oracle이 서명하는 등록 데이터
 */
export class RegistrationData extends Struct({
  commitment: Field,
  verificationLevel: Field,
  expiresAt: UInt64,
  nonce: Field, // replay attack 방지
}) {
  toFields(): Field[] {
    return [
      this.commitment,
      this.verificationLevel,
      this.expiresAt.value,
      this.nonce,
    ];
  }
}

/**
 * 나이 증명 입력
 */
export class AgeProofInput extends Struct({
  secret: Field,
  birthYear: Field,
  district: Field,
  minAge: Field,
  currentYear: Field,
}) {}

/**
 * 거주지 증명 입력
 */
export class ResidencyProofInput extends Struct({
  secret: Field,
  birthYear: Field,
  district: Field,
  requiredDistrict: Field,
}) {}

/**
 * zkID 스마트 컨트랙트
 */
export class ZkID extends SmartContract {
  // ============================================
  // On-chain State (8 Fields 제한)
  // ============================================

  /** 시민 레지스트리 Merkle Root */
  @state(Field) citizenRegistryRoot = State<Field>();

  /** 사용된 commitment Nullifier Root (중복 등록 방지) */
  @state(Field) commitmentNullifierRoot = State<Field>();

  /** Oracle 공개키 해시 (신원 확인 권한) */
  @state(Field) oraclePublicKeyHash = State<Field>();

  /** 총 등록 시민 수 */
  @state(UInt64) totalCitizens = State<UInt64>();

  /** 사용된 nonce의 Root (replay attack 방지) */
  @state(Field) usedNonceRoot = State<Field>();

  /** 컨트랙트 상태 */
  @state(Field) contractStatus = State<Field>();

  // ============================================
  // Events
  // ============================================

  events = {
    'citizen-registered': CitizenRegisteredEvent,
    'citizen-revoked': Field,
  };

  // ============================================
  // Initialization
  // ============================================

  /**
   * 컨트랙트 초기화
   * @param oraclePublicKey - 신원 확인 Oracle의 공개키
   */
  @method async initializeContract(oraclePublicKey: PublicKey) {
    // 상태가 초기화되지 않았는지 확인
    const currentStatus = this.contractStatus.getAndRequireEquals();
    currentStatus.assertEquals(Field(0), 'Contract already initialized');

    // 빈 Merkle Tree의 루트 설정
    const emptyRoot = new MerkleTree(CITIZEN_TREE_HEIGHT).getRoot();
    this.citizenRegistryRoot.set(emptyRoot);
    this.commitmentNullifierRoot.set(emptyRoot);
    this.usedNonceRoot.set(emptyRoot);

    // Oracle 공개키 해시 저장
    const oracleHash = Poseidon.hash(oraclePublicKey.toFields());
    this.oraclePublicKeyHash.set(oracleHash);

    // 초기 카운터
    this.totalCitizens.set(UInt64.zero);

    // 활성 상태로 설정
    this.contractStatus.set(STATUS.ACTIVE);
  }

  // ============================================
  // Citizen Registration
  // ============================================

  /**
   * 새 시민 등록
   *
   * 프로세스:
   * 1. Oracle이 오프라인에서 신원 확인
   * 2. 사용자가 secret 생성하고 commitment 계산
   * 3. Oracle이 commitment에 서명
   * 4. 이 메소드로 블록체인에 등록
   *
   * @param registrationData - Oracle이 서명한 등록 데이터
   * @param oracleSignature - Oracle의 서명
   * @param oraclePublicKey - Oracle의 공개키
   * @param citizenWitness - 시민 레지스트리 Merkle 증명
   * @param nullifierWitness - Nullifier Merkle 증명
   * @param nonceWitness - Nonce Merkle 증명
   */
  @method async registerCitizen(
    registrationData: RegistrationData,
    oracleSignature: Signature,
    oraclePublicKey: PublicKey,
    citizenWitness: CitizenWitness,
    nullifierWitness: NullifierWitness,
    nonceWitness: NullifierWitness
  ) {
    // 컨트랙트가 활성 상태인지 확인
    const status = this.contractStatus.getAndRequireEquals();
    status.assertEquals(STATUS.ACTIVE, 'Contract is not active');

    // Oracle 공개키 검증
    const storedOracleHash = this.oraclePublicKeyHash.getAndRequireEquals();
    const providedOracleHash = Poseidon.hash(oraclePublicKey.toFields());
    storedOracleHash.assertEquals(providedOracleHash, 'Invalid oracle public key');

    // Oracle 서명 검증
    const isValidSignature = oracleSignature.verify(
      oraclePublicKey,
      registrationData.toFields()
    );
    isValidSignature.assertTrue('Invalid oracle signature');

    // Nonce가 사용되지 않았는지 확인 (replay attack 방지)
    const currentNonceRoot = this.usedNonceRoot.getAndRequireEquals();
    const nonceRootCheck = nonceWitness.calculateRoot(Field(0));
    nonceRootCheck.assertEquals(currentNonceRoot, 'Nonce already used');

    // Nonce 사용 처리
    const newNonceRoot = nonceWitness.calculateRoot(registrationData.nonce);
    this.usedNonceRoot.set(newNonceRoot);

    // commitment가 이미 등록되지 않았는지 확인
    const currentNullifierRoot = this.commitmentNullifierRoot.getAndRequireEquals();
    const nullifierRootCheck = nullifierWitness.calculateRoot(Field(0));
    nullifierRootCheck.assertEquals(currentNullifierRoot, 'Commitment already registered');

    // commitment nullifier 등록
    const newNullifierRoot = nullifierWitness.calculateRoot(registrationData.commitment);
    this.commitmentNullifierRoot.set(newNullifierRoot);

    // 시민 레지스트리에 추가
    const currentRegistryRoot = this.citizenRegistryRoot.getAndRequireEquals();
    const registryRootCheck = citizenWitness.calculateRoot(Field(0));
    registryRootCheck.assertEquals(currentRegistryRoot, 'Invalid registry witness');

    // 새 시민 리프 해시 계산
    const currentTime = this.network.timestamp.getAndRequireEquals();
    const citizenLeaf = Poseidon.hash([
      registrationData.commitment,
      registrationData.verificationLevel,
      currentTime.value,
      registrationData.expiresAt.value,
    ]);

    // 새 루트 계산 및 저장
    const newRegistryRoot = citizenWitness.calculateRoot(citizenLeaf);
    this.citizenRegistryRoot.set(newRegistryRoot);

    // 카운터 증가
    const currentCount = this.totalCitizens.getAndRequireEquals();
    this.totalCitizens.set(currentCount.add(1));

    // 이벤트 발행
    this.emitEvent('citizen-registered', new CitizenRegisteredEvent({
      commitment: registrationData.commitment,
      verificationLevel: registrationData.verificationLevel,
      timestamp: currentTime,
    }));
  }

  // ============================================
  // Citizenship Proof Methods
  // ============================================

  /**
   * 시민 자격 증명 (기본)
   *
   * 등록된 시민임을 증명 (익명)
   * - 누가 증명하는지 알 수 없음
   * - commitment만으로 자격 확인
   */
  @method async proveCitizenship(
    secret: Field,
    birthYear: Field,
    district: Field,
    citizenWitness: CitizenWitness,
    storedVerificationLevel: Field,
    storedRegisteredAt: UInt64,
    storedExpiresAt: UInt64
  ): Promise<Bool> {
    // commitment 재계산
    const commitment = Poseidon.hash([secret, birthYear, district]);

    // 시민 리프 재구성
    const citizenLeaf = Poseidon.hash([
      commitment,
      storedVerificationLevel,
      storedRegisteredAt.value,
      storedExpiresAt.value,
    ]);

    // Merkle Tree에서 존재 확인
    const registryRoot = this.citizenRegistryRoot.getAndRequireEquals();
    const computedRoot = citizenWitness.calculateRoot(citizenLeaf);
    computedRoot.assertEquals(registryRoot, 'Citizen not found in registry');

    // 만료 확인
    const currentTime = this.network.timestamp.getAndRequireEquals();
    const isNotExpired = currentTime.lessThan(storedExpiresAt);
    isNotExpired.assertTrue('Citizenship has expired');

    return Bool(true);
  }

  /**
   * 나이 증명 (특정 나이 이상임을 증명)
   *
   * 실제 나이를 공개하지 않고 조건만 증명
   * 예: "18세 이상입니다" (실제 나이는 비공개)
   */
  @method async proveAge(
    input: AgeProofInput,
    citizenWitness: CitizenWitness,
    storedVerificationLevel: Field,
    storedRegisteredAt: UInt64,
    storedExpiresAt: UInt64
  ): Promise<Bool> {
    // commitment 재계산
    const commitment = Poseidon.hash([input.secret, input.birthYear, input.district]);

    // 시민 리프 재구성
    const citizenLeaf = Poseidon.hash([
      commitment,
      storedVerificationLevel,
      storedRegisteredAt.value,
      storedExpiresAt.value,
    ]);

    // Merkle Tree에서 존재 확인
    const registryRoot = this.citizenRegistryRoot.getAndRequireEquals();
    const computedRoot = citizenWitness.calculateRoot(citizenLeaf);
    computedRoot.assertEquals(registryRoot, 'Citizen not found');

    // 나이 계산 및 조건 확인
    const age = input.currentYear.sub(input.birthYear);
    const meetsAgeRequirement = age.greaterThanOrEqual(input.minAge);
    meetsAgeRequirement.assertTrue('Does not meet age requirement');

    return Bool(true);
  }

  /**
   * 거주지 증명 (특정 지역 거주 증명)
   *
   * 실제 주소를 공개하지 않고 거주 지역만 증명
   */
  @method async proveResidency(
    input: ResidencyProofInput,
    citizenWitness: CitizenWitness,
    storedVerificationLevel: Field,
    storedRegisteredAt: UInt64,
    storedExpiresAt: UInt64
  ): Promise<Bool> {
    // commitment 재계산
    const commitment = Poseidon.hash([input.secret, input.birthYear, input.district]);

    // 시민 리프 재구성
    const citizenLeaf = Poseidon.hash([
      commitment,
      storedVerificationLevel,
      storedRegisteredAt.value,
      storedExpiresAt.value,
    ]);

    // Merkle Tree에서 존재 확인
    const registryRoot = this.citizenRegistryRoot.getAndRequireEquals();
    const computedRoot = citizenWitness.calculateRoot(citizenLeaf);
    computedRoot.assertEquals(registryRoot, 'Citizen not found');

    // 거주지 확인
    input.district.assertEquals(input.requiredDistrict, 'Does not meet residency requirement');

    return Bool(true);
  }

  /**
   * 복합 자격 증명 (나이 + 거주지 동시 증명)
   */
  @method async proveEligibility(
    secret: Field,
    birthYear: Field,
    district: Field,
    minAge: Field,
    currentYear: Field,
    requiredDistrict: Field,
    citizenWitness: CitizenWitness,
    storedVerificationLevel: Field,
    storedRegisteredAt: UInt64,
    storedExpiresAt: UInt64,
    minVerificationLevel: Field
  ): Promise<Bool> {
    // commitment 재계산
    const commitment = Poseidon.hash([secret, birthYear, district]);

    // 시민 리프 재구성
    const citizenLeaf = Poseidon.hash([
      commitment,
      storedVerificationLevel,
      storedRegisteredAt.value,
      storedExpiresAt.value,
    ]);

    // Merkle Tree에서 존재 확인
    const registryRoot = this.citizenRegistryRoot.getAndRequireEquals();
    const computedRoot = citizenWitness.calculateRoot(citizenLeaf);
    computedRoot.assertEquals(registryRoot, 'Citizen not found');

    // 만료 확인
    const currentTime = this.network.timestamp.getAndRequireEquals();
    currentTime.lessThan(storedExpiresAt).assertTrue('Citizenship expired');

    // 나이 확인
    const age = currentYear.sub(birthYear);
    age.greaterThanOrEqual(minAge).assertTrue('Age requirement not met');

    // 거주지 확인 (0이면 모든 지역 허용)
    const districtMatch = Provable.if(
      requiredDistrict.equals(Field(0)),
      Bool(true),
      district.equals(requiredDistrict)
    );
    districtMatch.assertTrue('Residency requirement not met');

    // 검증 수준 확인
    storedVerificationLevel.greaterThanOrEqual(minVerificationLevel)
      .assertTrue('Verification level not sufficient');

    return Bool(true);
  }

  // ============================================
  // Administrative Methods
  // ============================================

  /**
   * Oracle 공개키 업데이트
   */
  @method async updateOracle(
    newOraclePublicKey: PublicKey,
    adminSignature: Signature
  ) {
    // TODO: 관리자 권한 확인 로직
    const newOracleHash = Poseidon.hash(newOraclePublicKey.toFields());
    this.oraclePublicKeyHash.set(newOracleHash);
  }

  /**
   * 시민 자격 해지 (관리자 전용)
   */
  @method async revokeCitizenship(
    commitment: Field,
    citizenWitness: CitizenWitness,
    citizenLeaf: Field,
    adminSignature: Signature
  ) {
    // TODO: 관리자 권한 확인 로직

    // 현재 루트 확인
    const registryRoot = this.citizenRegistryRoot.getAndRequireEquals();
    citizenWitness.calculateRoot(citizenLeaf).assertEquals(registryRoot);

    // 리프를 0으로 설정 (삭제)
    const newRoot = citizenWitness.calculateRoot(Field(0));
    this.citizenRegistryRoot.set(newRoot);

    // 카운터 감소
    const currentCount = this.totalCitizens.getAndRequireEquals();
    this.totalCitizens.set(currentCount.sub(1));

    // 이벤트 발행
    this.emitEvent('citizen-revoked', commitment);
  }
}
