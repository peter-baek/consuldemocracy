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

import { ZkVote, CreatePollInput, CastVoteInput } from './ZkVote.js';
import { AggregationState, VoteInput } from './VoteAggregator.js';
import { CitizenWitness, NullifierWitness, VoteWitness } from '../lib/merkle.js';
import { CITIZEN_TREE_HEIGHT, NULLIFIER_TREE_HEIGHT, VOTE_TREE_HEIGHT, VOTE_TYPE } from '../lib/constants.js';

describe('ZkVote', () => {
  let deployerAccount: Mina.TestPublicKey;
  let deployerKey: PrivateKey;
  let voter1Account: Mina.TestPublicKey;
  let voter1Key: PrivateKey;
  let voter2Account: Mina.TestPublicKey;
  let voter2Key: PrivateKey;
  let zkApp: ZkVote;
  let zkAppAddress: PublicKey;
  let zkAppPrivateKey: PrivateKey;
  let zkIdAddress: PublicKey;

  // Merkle Trees
  let pollsTree: MerkleTree;
  let nullifierTree: MerkleTree;
  let citizenTree: MerkleTree;
  let eligibleVotersTree: MerkleTree;

  // Voter data
  let voter1Secret: Field;
  let voter1BirthYear: Field;
  let voter1District: Field;
  let voter1Commitment: Field;

  beforeAll(async () => {
    await ZkVote.compile();
  });

  beforeEach(async () => {
    const Local = await Mina.LocalBlockchain({ proofsEnabled: false });
    Mina.setActiveInstance(Local);

    [deployerAccount, voter1Account, voter2Account] = Local.testAccounts;
    deployerKey = deployerAccount.key;
    voter1Key = voter1Account.key;
    voter2Key = voter2Account.key;

    zkAppPrivateKey = PrivateKey.random();
    zkAppAddress = zkAppPrivateKey.toPublicKey();
    zkApp = new ZkVote(zkAppAddress);

    zkIdAddress = PrivateKey.random().toPublicKey();

    // Initialize trees
    pollsTree = new MerkleTree(VOTE_TREE_HEIGHT);
    nullifierTree = new MerkleTree(NULLIFIER_TREE_HEIGHT);
    citizenTree = new MerkleTree(CITIZEN_TREE_HEIGHT);
    eligibleVotersTree = new MerkleTree(VOTE_TREE_HEIGHT);

    // Voter data
    voter1Secret = Field.random();
    voter1BirthYear = Field(1990);
    voter1District = Field(1);
    voter1Commitment = Poseidon.hash([voter1Secret, voter1BirthYear, voter1District]);

    // Register voter in citizen tree
    const citizenLeaf = Poseidon.hash([
      voter1Commitment,
      Field(3), // verification level
      UInt64.from(Date.now()).value,
      UInt64.from(Date.now() + 365 * 24 * 60 * 60 * 1000).value,
    ]);
    citizenTree.setLeaf(0n, citizenLeaf);

    // Add voter to eligible voters
    eligibleVotersTree.setLeaf(0n, voter1Commitment);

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
    it('should initialize with correct zkId address', async () => {
      const storedZkIdAddress = zkApp.zkIdAddress.get();
      expect(storedZkIdAddress).toEqual(zkIdAddress);
    });

    it('should initialize with zero polls', async () => {
      const totalPolls = zkApp.totalPolls.get();
      expect(totalPolls).toEqual(UInt64.zero);
    });

    it('should initialize with zero votes', async () => {
      const totalVotes = zkApp.totalVotesCast.get();
      expect(totalVotes).toEqual(UInt64.zero);
    });
  });

  describe('Poll Creation', () => {
    it('should create a new poll', async () => {
      const pollId = Field(1);
      const futureTime = UInt64.from(Date.now() + 1000);
      const endTime = UInt64.from(Date.now() + 86400000);

      const input = new CreatePollInput({
        pollId,
        titleHash: Poseidon.hash([Field(1), Field(2)]),
        descriptionHash: Poseidon.hash([Field(3), Field(4)]),
        optionsRoot: Field(0),
        eligibleVotersRoot: eligibleVotersTree.getRoot(),
        voteType: VOTE_TYPE.YES_NO,
        startTime: futureTime,
        endTime,
      });

      const pollWitness = new VoteWitness(pollsTree.getWitness(0n));
      const citizenWitness = new CitizenWitness(citizenTree.getWitness(0n));

      const txn = await Mina.transaction(deployerAccount, async () => {
        await zkApp.createPoll(
          input,
          voter1Secret,
          voter1BirthYear,
          voter1District,
          citizenWitness,
          Field(3),
          UInt64.from(Date.now()),
          UInt64.from(Date.now() + 365 * 24 * 60 * 60 * 1000),
          pollWitness
        );
      });
      await txn.prove();
      await txn.sign([deployerKey]).send();

      const totalPolls = zkApp.totalPolls.get();
      expect(totalPolls).toEqual(UInt64.from(1));
    });
  });

  describe('Vote Casting', () => {
    it('should compute nullifier correctly', () => {
      const input = new CastVoteInput({
        pollId: Field(1),
        optionId: Field(0),
        voterSecret: voter1Secret,
        birthYear: voter1BirthYear,
        district: voter1District,
      });

      const nullifier = input.computeNullifier();
      const expectedNullifier = Poseidon.hash([voter1Secret, Field(1)]);

      expect(nullifier).toEqual(expectedNullifier);
    });

    it('should compute voter commitment correctly', () => {
      const input = new CastVoteInput({
        pollId: Field(1),
        optionId: Field(0),
        voterSecret: voter1Secret,
        birthYear: voter1BirthYear,
        district: voter1District,
      });

      const commitment = input.computeVoterCommitment();
      expect(commitment).toEqual(voter1Commitment);
    });
  });

  describe('Vote Aggregation', () => {
    it('should initialize aggregation state correctly', () => {
      const pollId = Field(1);
      const state = AggregationState.init(pollId);

      expect(state.pollId).toEqual(pollId);
      expect(state.totalVotes).toEqual(UInt64.zero);
      expect(state.optionCounts[0]).toEqual(UInt64.zero);
    });

    it('should create vote input', () => {
      const vote = new VoteInput({
        pollId: Field(1),
        optionId: Field(0),
        nullifier: Field.random(),
      });

      expect(vote.pollId).toEqual(Field(1));
      expect(vote.optionId).toEqual(Field(0));
    });
  });
});
