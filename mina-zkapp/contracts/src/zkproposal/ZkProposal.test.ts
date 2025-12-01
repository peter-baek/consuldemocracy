import {
  Field,
  Mina,
  PrivateKey,
  PublicKey,
  AccountUpdate,
  MerkleTree,
  Poseidon,
  UInt64,
  Bool,
} from 'o1js';

import { ZkProposal, CreateProposalInput, SupportProposalInput, Milestone } from './ZkProposal.js';
import { CitizenWitness, NullifierWitness, ProposalWitness } from '../lib/merkle.js';
import { Proposal } from '../lib/types.js';
import { CITIZEN_TREE_HEIGHT, NULLIFIER_TREE_HEIGHT, PROPOSAL_TREE_HEIGHT, STATUS } from '../lib/constants.js';

describe('ZkProposal', () => {
  let deployerAccount: Mina.TestPublicKey;
  let deployerKey: PrivateKey;
  let authorAccount: Mina.TestPublicKey;
  let authorKey: PrivateKey;
  let supporterAccount: Mina.TestPublicKey;
  let supporterKey: PrivateKey;
  let zkApp: ZkProposal;
  let zkAppAddress: PublicKey;
  let zkAppPrivateKey: PrivateKey;
  let zkIdAddress: PublicKey;

  // Trees
  let proposalsTree: MerkleTree;
  let nullifierTree: MerkleTree;
  let citizenTree: MerkleTree;

  // Author data
  let authorSecret: Field;
  let authorBirthYear: Field;
  let authorDistrict: Field;
  let authorCommitment: Field;

  // Supporter data
  let supporterSecret: Field;
  let supporterBirthYear: Field;
  let supporterDistrict: Field;
  let supporterCommitment: Field;

  beforeAll(async () => {
    await ZkProposal.compile();
  });

  beforeEach(async () => {
    const Local = await Mina.LocalBlockchain({ proofsEnabled: false });
    Mina.setActiveInstance(Local);

    [deployerAccount, authorAccount, supporterAccount] = Local.testAccounts;
    deployerKey = deployerAccount.key;
    authorKey = authorAccount.key;
    supporterKey = supporterAccount.key;

    zkAppPrivateKey = PrivateKey.random();
    zkAppAddress = zkAppPrivateKey.toPublicKey();
    zkApp = new ZkProposal(zkAppAddress);

    zkIdAddress = PrivateKey.random().toPublicKey();

    // Initialize trees
    proposalsTree = new MerkleTree(PROPOSAL_TREE_HEIGHT);
    nullifierTree = new MerkleTree(NULLIFIER_TREE_HEIGHT);
    citizenTree = new MerkleTree(CITIZEN_TREE_HEIGHT);

    // Author data
    authorSecret = Field.random();
    authorBirthYear = Field(1985);
    authorDistrict = Field(2);
    authorCommitment = Poseidon.hash([authorSecret, authorBirthYear, authorDistrict]);

    // Supporter data
    supporterSecret = Field.random();
    supporterBirthYear = Field(1990);
    supporterDistrict = Field(1);
    supporterCommitment = Poseidon.hash([supporterSecret, supporterBirthYear, supporterDistrict]);

    // Register author in citizen tree
    const authorLeaf = Poseidon.hash([
      authorCommitment,
      Field(3),
      UInt64.from(Date.now()).value,
      UInt64.from(Date.now() + 365 * 24 * 60 * 60 * 1000).value,
    ]);
    citizenTree.setLeaf(0n, authorLeaf);

    // Register supporter in citizen tree
    const supporterLeaf = Poseidon.hash([
      supporterCommitment,
      Field(3),
      UInt64.from(Date.now()).value,
      UInt64.from(Date.now() + 365 * 24 * 60 * 60 * 1000).value,
    ]);
    citizenTree.setLeaf(1n, supporterLeaf);

    // Deploy
    const deployTxn = await Mina.transaction(deployerAccount, async () => {
      AccountUpdate.fundNewAccount(deployerAccount);
      await zkApp.deploy();
    });
    await deployTxn.prove();
    await deployTxn.sign([deployerKey, zkAppPrivateKey]).send();

    // Initialize with threshold of 10 supports
    const initTxn = await Mina.transaction(deployerAccount, async () => {
      await zkApp.initializeContract(zkIdAddress, UInt64.from(10));
    });
    await initTxn.prove();
    await initTxn.sign([deployerKey]).send();
  });

  describe('Initialization', () => {
    it('should initialize with correct threshold', async () => {
      const threshold = zkApp.supportThreshold.get();
      expect(threshold).toEqual(UInt64.from(10));
    });

    it('should initialize with zero proposals', async () => {
      const totalProposals = zkApp.totalProposals.get();
      expect(totalProposals).toEqual(UInt64.zero);
    });
  });

  describe('Proposal Creation', () => {
    it('should create a new proposal', async () => {
      const proposalId = Field(1);
      const contentHash = Poseidon.hash([Field(1), Field(2), Field(3)]);

      const input = new CreateProposalInput({
        proposalId,
        contentHash,
        categoryId: Field(1),
        duration: UInt64.from(7 * 24 * 60 * 60 * 1000), // 7 days
      });

      const citizenWitness = new CitizenWitness(citizenTree.getWitness(0n));
      const proposalWitness = new ProposalWitness(proposalsTree.getWitness(0n));

      const txn = await Mina.transaction(authorAccount, async () => {
        await zkApp.createProposal(
          input,
          authorSecret,
          authorBirthYear,
          authorDistrict,
          citizenWitness,
          citizenTree.getRoot(),
          Field(3),
          UInt64.from(Date.now()),
          UInt64.from(Date.now() + 365 * 24 * 60 * 60 * 1000),
          proposalWitness
        );
      });
      await txn.prove();
      await txn.sign([authorKey]).send();

      const totalProposals = zkApp.totalProposals.get();
      expect(totalProposals).toEqual(UInt64.from(1));
    });
  });

  describe('Proposal Support', () => {
    it('should compute nullifier correctly', () => {
      const input = new SupportProposalInput({
        proposalId: Field(1),
        isSupport: Bool(true),
        voterSecret: supporterSecret,
        birthYear: supporterBirthYear,
        district: supporterDistrict,
      });

      const nullifier = input.computeNullifier();
      const expectedNullifier = Poseidon.hash([supporterSecret, Field(1)]);

      expect(nullifier).toEqual(expectedNullifier);
    });

    it('should compute voter commitment correctly', () => {
      const input = new SupportProposalInput({
        proposalId: Field(1),
        isSupport: Bool(true),
        voterSecret: supporterSecret,
        birthYear: supporterBirthYear,
        district: supporterDistrict,
      });

      const commitment = input.computeVoterCommitment();
      expect(commitment).toEqual(supporterCommitment);
    });
  });

  describe('Milestone', () => {
    it('should create milestone hash correctly', () => {
      const milestone = new Milestone({
        proposalId: Field(1),
        milestoneId: Field(1),
        titleHash: Poseidon.hash([Field(1)]),
        descriptionHash: Poseidon.hash([Field(2)]),
        completedAt: UInt64.zero,
        status: Field(0),
      });

      const hash = milestone.hash();
      expect(hash).toBeDefined();
    });
  });
});
