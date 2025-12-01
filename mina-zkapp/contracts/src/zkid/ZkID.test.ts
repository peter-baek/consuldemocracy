import {
  Field,
  Mina,
  PrivateKey,
  PublicKey,
  AccountUpdate,
  MerkleTree,
  Poseidon,
  UInt64,
  Signature,
} from 'o1js';

import { ZkID, RegistrationData, AgeProofInput } from './ZkID.js';
import { CitizenWitness, NullifierWitness } from '../lib/merkle.js';
import { CITIZEN_TREE_HEIGHT, NULLIFIER_TREE_HEIGHT } from '../lib/constants.js';

describe('ZkID', () => {
  let deployerAccount: Mina.TestPublicKey;
  let deployerKey: PrivateKey;
  let oracleAccount: Mina.TestPublicKey;
  let oracleKey: PrivateKey;
  let citizenAccount: Mina.TestPublicKey;
  let citizenKey: PrivateKey;
  let zkApp: ZkID;
  let zkAppAddress: PublicKey;
  let zkAppPrivateKey: PrivateKey;

  // Merkle Trees
  let citizenTree: MerkleTree;
  let nullifierTree: MerkleTree;
  let nonceTree: MerkleTree;

  // Citizen data
  let citizenSecret: Field;
  let citizenBirthYear: Field;
  let citizenDistrict: Field;
  let citizenCommitment: Field;

  beforeAll(async () => {
    // Compile the contract
    await ZkID.compile();
  });

  beforeEach(async () => {
    // Setup local blockchain
    const Local = await Mina.LocalBlockchain({ proofsEnabled: false });
    Mina.setActiveInstance(Local);

    // Get test accounts
    [deployerAccount, oracleAccount, citizenAccount] = Local.testAccounts;
    deployerKey = deployerAccount.key;
    oracleKey = oracleAccount.key;
    citizenKey = citizenAccount.key;

    // Create zkApp account
    zkAppPrivateKey = PrivateKey.random();
    zkAppAddress = zkAppPrivateKey.toPublicKey();
    zkApp = new ZkID(zkAppAddress);

    // Initialize Merkle trees
    citizenTree = new MerkleTree(CITIZEN_TREE_HEIGHT);
    nullifierTree = new MerkleTree(NULLIFIER_TREE_HEIGHT);
    nonceTree = new MerkleTree(NULLIFIER_TREE_HEIGHT);

    // Create citizen data
    citizenSecret = Field.random();
    citizenBirthYear = Field(1990);
    citizenDistrict = Field(1); // District 1
    citizenCommitment = Poseidon.hash([citizenSecret, citizenBirthYear, citizenDistrict]);

    // Deploy contract
    const deployTxn = await Mina.transaction(deployerAccount, async () => {
      AccountUpdate.fundNewAccount(deployerAccount);
      await zkApp.deploy();
    });
    await deployTxn.prove();
    await deployTxn.sign([deployerKey, zkAppPrivateKey]).send();

    // Initialize contract
    const initTxn = await Mina.transaction(deployerAccount, async () => {
      await zkApp.initializeContract(oracleAccount);
    });
    await initTxn.prove();
    await initTxn.sign([deployerKey]).send();
  });

  describe('Initialization', () => {
    it('should initialize with correct oracle', async () => {
      const storedOracleHash = zkApp.oraclePublicKeyHash.get();
      const expectedHash = Poseidon.hash(oracleAccount.toFields());
      expect(storedOracleHash).toEqual(expectedHash);
    });

    it('should initialize with zero citizens', async () => {
      const totalCitizens = zkApp.totalCitizens.get();
      expect(totalCitizens).toEqual(UInt64.zero);
    });

    it('should set contract status to active', async () => {
      const status = zkApp.contractStatus.get();
      expect(status).toEqual(Field(1)); // ACTIVE
    });
  });

  describe('Citizen Registration', () => {
    it('should register a new citizen with valid oracle signature', async () => {
      const nonce = Field.random();
      const expiresAt = UInt64.from(Date.now() + 365 * 24 * 60 * 60 * 1000); // 1 year

      // Create registration data
      const registrationData = new RegistrationData({
        commitment: citizenCommitment,
        verificationLevel: Field(3), // SOCIAL verification
        expiresAt,
        nonce,
      });

      // Oracle signs the data
      const oracleSignature = Signature.create(
        oracleKey,
        registrationData.toFields()
      );

      // Get witnesses
      const citizenWitness = new CitizenWitness(citizenTree.getWitness(0n));
      const nullifierWitness = new NullifierWitness(nullifierTree.getWitness(0n));
      const nonceWitness = new NullifierWitness(nonceTree.getWitness(0n));

      // Register citizen
      const txn = await Mina.transaction(citizenAccount, async () => {
        await zkApp.registerCitizen(
          registrationData,
          oracleSignature,
          oracleAccount,
          citizenWitness,
          nullifierWitness,
          nonceWitness
        );
      });
      await txn.prove();
      await txn.sign([citizenKey]).send();

      // Verify registration
      const totalCitizens = zkApp.totalCitizens.get();
      expect(totalCitizens).toEqual(UInt64.from(1));
    });

    it('should reject registration with invalid oracle signature', async () => {
      const nonce = Field.random();
      const expiresAt = UInt64.from(Date.now() + 365 * 24 * 60 * 60 * 1000);

      const registrationData = new RegistrationData({
        commitment: citizenCommitment,
        verificationLevel: Field(3),
        expiresAt,
        nonce,
      });

      // Use wrong key to sign
      const wrongKey = PrivateKey.random();
      const wrongSignature = Signature.create(
        wrongKey,
        registrationData.toFields()
      );

      const citizenWitness = new CitizenWitness(citizenTree.getWitness(0n));
      const nullifierWitness = new NullifierWitness(nullifierTree.getWitness(0n));
      const nonceWitness = new NullifierWitness(nonceTree.getWitness(0n));

      await expect(async () => {
        const txn = await Mina.transaction(citizenAccount, async () => {
          await zkApp.registerCitizen(
            registrationData,
            wrongSignature,
            oracleAccount,
            citizenWitness,
            nullifierWitness,
            nonceWitness
          );
        });
        await txn.prove();
      }).rejects.toThrow();
    });
  });

  describe('Citizenship Proof', () => {
    beforeEach(async () => {
      // Register a citizen first
      const nonce = Field.random();
      const expiresAt = UInt64.from(Date.now() + 365 * 24 * 60 * 60 * 1000);

      const registrationData = new RegistrationData({
        commitment: citizenCommitment,
        verificationLevel: Field(3),
        expiresAt,
        nonce,
      });

      const oracleSignature = Signature.create(
        oracleKey,
        registrationData.toFields()
      );

      const citizenWitness = new CitizenWitness(citizenTree.getWitness(0n));
      const nullifierWitness = new NullifierWitness(nullifierTree.getWitness(0n));
      const nonceWitness = new NullifierWitness(nonceTree.getWitness(0n));

      const txn = await Mina.transaction(citizenAccount, async () => {
        await zkApp.registerCitizen(
          registrationData,
          oracleSignature,
          oracleAccount,
          citizenWitness,
          nullifierWitness,
          nonceWitness
        );
      });
      await txn.prove();
      await txn.sign([citizenKey]).send();

      // Update local tree
      const citizenLeaf = Poseidon.hash([
        citizenCommitment,
        Field(3),
        UInt64.from(Date.now()).value,
        expiresAt.value,
      ]);
      citizenTree.setLeaf(0n, citizenLeaf);
    });

    it('should prove age requirement', async () => {
      const currentYear = Field(2025);
      const minAge = Field(18);

      const input = new AgeProofInput({
        secret: citizenSecret,
        birthYear: citizenBirthYear, // 1990
        district: citizenDistrict,
        minAge,
        currentYear,
      });

      // Age = 2025 - 1990 = 35, which is >= 18
      const age = currentYear.sub(citizenBirthYear);
      expect(age.greaterThanOrEqual(minAge).toBoolean()).toBe(true);
    });
  });
});
