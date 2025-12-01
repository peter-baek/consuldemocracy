import {
  Field,
  Mina,
  PrivateKey,
  PublicKey,
  AccountUpdate,
  MerkleTree,
  Poseidon,
  UInt64,
} from 'o1js';

import {
  ZkBudget,
  BudgetCycleConfig,
  CreateInvestmentInput,
  BudgetVoteInput,
  Allocation,
  BudgetCycleState,
} from './ZkBudget.js';
import { CitizenWitness, NullifierWitness, BudgetWitness } from '../lib/merkle.js';
import { CITIZEN_TREE_HEIGHT, NULLIFIER_TREE_HEIGHT, BUDGET_TREE_HEIGHT } from '../lib/constants.js';

describe('ZkBudget', () => {
  let deployerAccount: Mina.TestPublicKey;
  let deployerKey: PrivateKey;
  let citizenAccount: Mina.TestPublicKey;
  let citizenKey: PrivateKey;
  let zkApp: ZkBudget;
  let zkAppAddress: PublicKey;
  let zkAppPrivateKey: PrivateKey;
  let zkIdAddress: PublicKey;

  // Trees
  let investmentsTree: MerkleTree;
  let nullifierTree: MerkleTree;
  let citizenTree: MerkleTree;

  // Citizen data
  let citizenSecret: Field;
  let citizenBirthYear: Field;
  let citizenDistrict: Field;
  let citizenCommitment: Field;

  beforeAll(async () => {
    await ZkBudget.compile();
  });

  beforeEach(async () => {
    const Local = await Mina.LocalBlockchain({ proofsEnabled: false });
    Mina.setActiveInstance(Local);

    [deployerAccount, citizenAccount] = Local.testAccounts;
    deployerKey = deployerAccount.key;
    citizenKey = citizenAccount.key;

    zkAppPrivateKey = PrivateKey.random();
    zkAppAddress = zkAppPrivateKey.toPublicKey();
    zkApp = new ZkBudget(zkAppAddress);

    zkIdAddress = PrivateKey.random().toPublicKey();

    // Initialize trees
    investmentsTree = new MerkleTree(BUDGET_TREE_HEIGHT);
    nullifierTree = new MerkleTree(NULLIFIER_TREE_HEIGHT);
    citizenTree = new MerkleTree(CITIZEN_TREE_HEIGHT);

    // Citizen data
    citizenSecret = Field.random();
    citizenBirthYear = Field(1992);
    citizenDistrict = Field(3);
    citizenCommitment = Poseidon.hash([citizenSecret, citizenBirthYear, citizenDistrict]);

    // Register citizen
    const citizenLeaf = Poseidon.hash([
      citizenCommitment,
      Field(3),
      UInt64.from(Date.now()).value,
      UInt64.from(Date.now() + 365 * 24 * 60 * 60 * 1000).value,
    ]);
    citizenTree.setLeaf(0n, citizenLeaf);

    // Deploy
    const deployTxn = await Mina.transaction(deployerAccount, async () => {
      AccountUpdate.fundNewAccount(deployerAccount);
      await zkApp.deploy();
    });
    await deployTxn.prove();
    await deployTxn.sign([deployerKey, zkAppPrivateKey]).send();

    // Initialize
    const initTxn = await Mina.transaction(deployerAccount, async () => {
      await zkApp.initializeContract(zkIdAddress);
    });
    await initTxn.prove();
    await initTxn.sign([deployerKey]).send();
  });

  describe('Initialization', () => {
    it('should initialize with zero budget', async () => {
      const totalBudget = zkApp.totalBudget.get();
      expect(totalBudget).toEqual(UInt64.zero);
    });

    it('should initialize with no active phase', async () => {
      const currentPhase = zkApp.currentPhase.get();
      expect(currentPhase).toEqual(Field(0));
    });

    it('should initialize with zero investments', async () => {
      const totalInvestments = zkApp.totalInvestments.get();
      expect(totalInvestments).toEqual(UInt64.zero);
    });
  });

  describe('Budget Cycle', () => {
    it('should start a new budget cycle', async () => {
      const now = Date.now();
      const config = new BudgetCycleConfig({
        cycleId: Field(1),
        totalBudget: UInt64.from(1000000), // 1M
        maxInvestmentAmount: UInt64.from(100000),
        minInvestmentAmount: UInt64.from(1000),
        informationPhaseEnd: UInt64.from(now + 7 * 24 * 60 * 60 * 1000),
        proposalPhaseEnd: UInt64.from(now + 14 * 24 * 60 * 60 * 1000),
        votingPhaseEnd: UInt64.from(now + 21 * 24 * 60 * 60 * 1000),
      });

      const txn = await Mina.transaction(deployerAccount, async () => {
        await zkApp.startBudgetCycle(config);
      });
      await txn.prove();
      await txn.sign([deployerKey]).send();

      const totalBudget = zkApp.totalBudget.get();
      expect(totalBudget).toEqual(UInt64.from(1000000));

      const currentPhase = zkApp.currentPhase.get();
      expect(currentPhase).toEqual(Field(1)); // Information phase
    });
  });

  describe('Budget Vote Input', () => {
    it('should compute nullifier correctly', () => {
      const input = new BudgetVoteInput({
        cycleId: Field(1),
        allocations: Field(0),
        totalAllocated: UInt64.from(100),
        voterSecret: citizenSecret,
        birthYear: citizenBirthYear,
        district: citizenDistrict,
      });

      const nullifier = input.computeNullifier();
      const expectedNullifier = Poseidon.hash([citizenSecret, Field(1)]);

      expect(nullifier).toEqual(expectedNullifier);
    });

    it('should compute voter commitment correctly', () => {
      const input = new BudgetVoteInput({
        cycleId: Field(1),
        allocations: Field(0),
        totalAllocated: UInt64.from(100),
        voterSecret: citizenSecret,
        birthYear: citizenBirthYear,
        district: citizenDistrict,
      });

      const commitment = input.computeVoterCommitment();
      expect(commitment).toEqual(citizenCommitment);
    });
  });

  describe('Allocation', () => {
    it('should create allocation hash correctly', () => {
      const allocation = new Allocation({
        investmentId: Field(1),
        amount: UInt64.from(5000),
      });

      const hash = allocation.hash();
      const expectedHash = Poseidon.hash([Field(1), UInt64.from(5000).value]);

      expect(hash).toEqual(expectedHash);
    });
  });

  describe('Budget Cycle State', () => {
    it('should create cycle state correctly', () => {
      const state = new BudgetCycleState({
        cycleId: Field(1),
        totalBudget: UInt64.from(1000000),
        allocatedBudget: UInt64.zero,
        totalVoters: UInt64.zero,
        currentPhase: Field(1),
        investmentsRoot: Field(0),
        votesRoot: Field(0),
      });

      expect(state.cycleId).toEqual(Field(1));
      expect(state.totalBudget).toEqual(UInt64.from(1000000));
    });

    it('should compute state hash', () => {
      const state = new BudgetCycleState({
        cycleId: Field(1),
        totalBudget: UInt64.from(1000000),
        allocatedBudget: UInt64.zero,
        totalVoters: UInt64.zero,
        currentPhase: Field(1),
        investmentsRoot: Field(0),
        votesRoot: Field(0),
      });

      const hash = state.hash();
      expect(hash).toBeDefined();
    });
  });
});
