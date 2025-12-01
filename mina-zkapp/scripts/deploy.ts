/**
 * CONSUL Democracy on Mina - Deployment Script
 *
 * 사용법:
 * npx ts-node scripts/deploy.ts <network>
 *
 * 네트워크:
 * - local: 로컬 테스트넷
 * - devnet: Mina Devnet
 * - mainnet: Mina Mainnet
 */

import {
  Mina,
  PrivateKey,
  PublicKey,
  AccountUpdate,
  UInt64,
  Field,
} from 'o1js';

import { ZkID } from '../contracts/src/zkid/index.js';
import { ZkVote } from '../contracts/src/zkvote/index.js';
import { ZkProposal } from '../contracts/src/zkproposal/index.js';
import { ZkBudget } from '../contracts/src/zkbudget/index.js';
import { ZkLegislation } from '../contracts/src/zklegislation/index.js';

// Configuration
interface DeployConfig {
  network: 'local' | 'devnet' | 'mainnet';
  deployerPrivateKey: string;
  oraclePublicKey: string;
  supportThreshold: number;
  approvalThreshold: number;
}

// Contract addresses (will be populated during deployment)
interface DeployedContracts {
  zkId: PublicKey;
  zkVote: PublicKey;
  zkProposal: PublicKey;
  zkBudget: PublicKey;
  zkLegislation: PublicKey;
}

async function deploy(config: DeployConfig): Promise<DeployedContracts> {
  console.log('='.repeat(60));
  console.log('CONSUL DEMOCRACY on Mina - Deployment');
  console.log('='.repeat(60));
  console.log(`Network: ${config.network}`);
  console.log('');

  // Setup network
  let deployerKey: PrivateKey;
  let deployerAccount: PublicKey;

  if (config.network === 'local') {
    const Local = await Mina.LocalBlockchain({ proofsEnabled: true });
    Mina.setActiveInstance(Local);
    const testAccounts = Local.testAccounts;
    deployerAccount = testAccounts[0];
    deployerKey = testAccounts[0].key;
    console.log('Using local blockchain');
  } else {
    // For devnet/mainnet, use provided key
    deployerKey = PrivateKey.fromBase58(config.deployerPrivateKey);
    deployerAccount = deployerKey.toPublicKey();

    const networkUrl = config.network === 'devnet'
      ? 'https://api.minascan.io/node/devnet/v1/graphql'
      : 'https://api.minascan.io/node/mainnet/v1/graphql';

    const Network = Mina.Network(networkUrl);
    Mina.setActiveInstance(Network);
    console.log(`Connected to ${config.network}`);
  }

  console.log(`Deployer: ${deployerAccount.toBase58()}`);
  console.log('');

  // Compile contracts
  console.log('Compiling contracts...');

  console.log('  - Compiling zkID...');
  await ZkID.compile();

  console.log('  - Compiling zkVote...');
  await ZkVote.compile();

  console.log('  - Compiling zkProposal...');
  await ZkProposal.compile();

  console.log('  - Compiling zkBudget...');
  await ZkBudget.compile();

  console.log('  - Compiling zkLegislation...');
  await ZkLegislation.compile();

  console.log('All contracts compiled!');
  console.log('');

  // Generate contract keys
  const zkIdKey = PrivateKey.random();
  const zkVoteKey = PrivateKey.random();
  const zkProposalKey = PrivateKey.random();
  const zkBudgetKey = PrivateKey.random();
  const zkLegislationKey = PrivateKey.random();

  const contracts: DeployedContracts = {
    zkId: zkIdKey.toPublicKey(),
    zkVote: zkVoteKey.toPublicKey(),
    zkProposal: zkProposalKey.toPublicKey(),
    zkBudget: zkBudgetKey.toPublicKey(),
    zkLegislation: zkLegislationKey.toPublicKey(),
  };

  // Deploy zkID
  console.log('Deploying zkID...');
  const zkId = new ZkID(contracts.zkId);
  const deployZkIdTxn = await Mina.transaction(deployerAccount, async () => {
    AccountUpdate.fundNewAccount(deployerAccount);
    await zkId.deploy();
  });
  await deployZkIdTxn.prove();
  await deployZkIdTxn.sign([deployerKey, zkIdKey]).send();

  // Initialize zkID
  const oraclePublicKey = PublicKey.fromBase58(config.oraclePublicKey);
  const initZkIdTxn = await Mina.transaction(deployerAccount, async () => {
    await zkId.initializeContract(oraclePublicKey);
  });
  await initZkIdTxn.prove();
  await initZkIdTxn.sign([deployerKey]).send();
  console.log(`  zkID deployed at: ${contracts.zkId.toBase58()}`);

  // Deploy zkVote
  console.log('Deploying zkVote...');
  const zkVote = new ZkVote(contracts.zkVote);
  const deployZkVoteTxn = await Mina.transaction(deployerAccount, async () => {
    AccountUpdate.fundNewAccount(deployerAccount);
    await zkVote.deploy();
  });
  await deployZkVoteTxn.prove();
  await deployZkVoteTxn.sign([deployerKey, zkVoteKey]).send();

  // Initialize zkVote
  const initZkVoteTxn = await Mina.transaction(deployerAccount, async () => {
    await zkVote.initializeContract(contracts.zkId);
  });
  await initZkVoteTxn.prove();
  await initZkVoteTxn.sign([deployerKey]).send();
  console.log(`  zkVote deployed at: ${contracts.zkVote.toBase58()}`);

  // Deploy zkProposal
  console.log('Deploying zkProposal...');
  const zkProposal = new ZkProposal(contracts.zkProposal);
  const deployZkProposalTxn = await Mina.transaction(deployerAccount, async () => {
    AccountUpdate.fundNewAccount(deployerAccount);
    await zkProposal.deploy();
  });
  await deployZkProposalTxn.prove();
  await deployZkProposalTxn.sign([deployerKey, zkProposalKey]).send();

  // Initialize zkProposal
  const initZkProposalTxn = await Mina.transaction(deployerAccount, async () => {
    await zkProposal.initializeContract(
      contracts.zkId,
      UInt64.from(config.supportThreshold)
    );
  });
  await initZkProposalTxn.prove();
  await initZkProposalTxn.sign([deployerKey]).send();
  console.log(`  zkProposal deployed at: ${contracts.zkProposal.toBase58()}`);

  // Deploy zkBudget
  console.log('Deploying zkBudget...');
  const zkBudget = new ZkBudget(contracts.zkBudget);
  const deployZkBudgetTxn = await Mina.transaction(deployerAccount, async () => {
    AccountUpdate.fundNewAccount(deployerAccount);
    await zkBudget.deploy();
  });
  await deployZkBudgetTxn.prove();
  await deployZkBudgetTxn.sign([deployerKey, zkBudgetKey]).send();

  // Initialize zkBudget
  const initZkBudgetTxn = await Mina.transaction(deployerAccount, async () => {
    await zkBudget.initializeContract(contracts.zkId);
  });
  await initZkBudgetTxn.prove();
  await initZkBudgetTxn.sign([deployerKey]).send();
  console.log(`  zkBudget deployed at: ${contracts.zkBudget.toBase58()}`);

  // Deploy zkLegislation
  console.log('Deploying zkLegislation...');
  const zkLegislation = new ZkLegislation(contracts.zkLegislation);
  const deployZkLegislationTxn = await Mina.transaction(deployerAccount, async () => {
    AccountUpdate.fundNewAccount(deployerAccount);
    await zkLegislation.deploy();
  });
  await deployZkLegislationTxn.prove();
  await deployZkLegislationTxn.sign([deployerKey, zkLegislationKey]).send();

  // Initialize zkLegislation
  const initZkLegislationTxn = await Mina.transaction(deployerAccount, async () => {
    await zkLegislation.initializeContract(
      contracts.zkId,
      Field(config.approvalThreshold)
    );
  });
  await initZkLegislationTxn.prove();
  await initZkLegislationTxn.sign([deployerKey]).send();
  console.log(`  zkLegislation deployed at: ${contracts.zkLegislation.toBase58()}`);

  console.log('');
  console.log('='.repeat(60));
  console.log('Deployment Complete!');
  console.log('='.repeat(60));
  console.log('');
  console.log('Contract Addresses:');
  console.log(`  zkID:          ${contracts.zkId.toBase58()}`);
  console.log(`  zkVote:        ${contracts.zkVote.toBase58()}`);
  console.log(`  zkProposal:    ${contracts.zkProposal.toBase58()}`);
  console.log(`  zkBudget:      ${contracts.zkBudget.toBase58()}`);
  console.log(`  zkLegislation: ${contracts.zkLegislation.toBase58()}`);
  console.log('');

  return contracts;
}

// Main execution
const network = process.argv[2] as 'local' | 'devnet' | 'mainnet' || 'local';

const config: DeployConfig = {
  network,
  deployerPrivateKey: process.env.DEPLOYER_PRIVATE_KEY || '',
  oraclePublicKey: process.env.ORACLE_PUBLIC_KEY || PrivateKey.random().toPublicKey().toBase58(),
  supportThreshold: parseInt(process.env.SUPPORT_THRESHOLD || '100'),
  approvalThreshold: parseInt(process.env.APPROVAL_THRESHOLD || '50'),
};

deploy(config)
  .then((contracts) => {
    console.log('Deployment successful!');
    // Save contract addresses to file
    const fs = require('fs');
    fs.writeFileSync(
      'deployed-contracts.json',
      JSON.stringify({
        network,
        contracts: {
          zkId: contracts.zkId.toBase58(),
          zkVote: contracts.zkVote.toBase58(),
          zkProposal: contracts.zkProposal.toBase58(),
          zkBudget: contracts.zkBudget.toBase58(),
          zkLegislation: contracts.zkLegislation.toBase58(),
        },
        deployedAt: new Date().toISOString(),
      }, null, 2)
    );
    process.exit(0);
  })
  .catch((error) => {
    console.error('Deployment failed:', error);
    process.exit(1);
  });
