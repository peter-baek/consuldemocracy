/**
 * Mina Protocol Client
 *
 * Mina 블록체인 연결 및 지갑 통합
 */

import { Mina, PublicKey, Field, UInt64 } from 'o1js';

// Network configuration
export const NETWORKS = {
  mainnet: 'https://api.minascan.io/node/mainnet/v1/graphql',
  devnet: 'https://api.minascan.io/node/devnet/v1/graphql',
  local: 'http://localhost:8080/graphql',
} as const;

export type NetworkType = keyof typeof NETWORKS;

// Auro Wallet types
interface AuroWallet {
  requestAccounts(): Promise<string[]>;
  requestNetwork(): Promise<{ chainId: string }>;
  sendTransaction(params: {
    transaction: string;
    feePayer?: { fee?: number; memo?: string };
  }): Promise<{ hash: string }>;
  signMessage(params: { message: string }): Promise<{ signature: string }>;
  on(event: string, handler: (...args: unknown[]) => void): void;
  off(event: string, handler: (...args: unknown[]) => void): void;
}

declare global {
  interface Window {
    mina?: AuroWallet;
  }
}

// Client state
let currentNetwork: NetworkType = 'devnet';
let connectedAccount: string | null = null;

/**
 * Mina 네트워크 초기화
 */
export async function initNetwork(network: NetworkType): Promise<void> {
  currentNetwork = network;

  if (network === 'local') {
    const Local = await Mina.LocalBlockchain({ proofsEnabled: false });
    Mina.setActiveInstance(Local);
  } else {
    const Network = Mina.Network(NETWORKS[network]);
    Mina.setActiveInstance(Network);
  }

  console.log(`Connected to ${network}`);
}

/**
 * 현재 네트워크 반환
 */
export function getCurrentNetwork(): NetworkType {
  return currentNetwork;
}

/**
 * Auro 지갑 연결
 */
export async function connectWallet(): Promise<string> {
  if (typeof window === 'undefined' || !window.mina) {
    throw new Error('Auro wallet not found. Please install Auro Wallet extension.');
  }

  try {
    const accounts = await window.mina.requestAccounts();

    if (accounts.length === 0) {
      throw new Error('No accounts found');
    }

    connectedAccount = accounts[0];
    console.log(`Connected to wallet: ${connectedAccount}`);

    return connectedAccount;
  } catch (error) {
    console.error('Failed to connect wallet:', error);
    throw error;
  }
}

/**
 * 지갑 연결 해제
 */
export function disconnectWallet(): void {
  connectedAccount = null;
}

/**
 * 연결된 계정 반환
 */
export function getConnectedAccount(): string | null {
  return connectedAccount;
}

/**
 * 지갑 연결 상태 확인
 */
export function isWalletConnected(): boolean {
  return connectedAccount !== null;
}

/**
 * 트랜잭션 서명 및 전송
 */
export async function sendTransaction(
  transaction: string,
  fee?: number,
  memo?: string
): Promise<string> {
  if (!window.mina) {
    throw new Error('Auro wallet not found');
  }

  if (!connectedAccount) {
    throw new Error('Wallet not connected');
  }

  const result = await window.mina.sendTransaction({
    transaction,
    feePayer: {
      fee,
      memo,
    },
  });

  return result.hash;
}

/**
 * 메시지 서명
 */
export async function signMessage(message: string): Promise<string> {
  if (!window.mina) {
    throw new Error('Auro wallet not found');
  }

  if (!connectedAccount) {
    throw new Error('Wallet not connected');
  }

  const result = await window.mina.signMessage({ message });
  return result.signature;
}

/**
 * 계정 변경 이벤트 리스너
 */
export function onAccountChange(handler: (accounts: string[]) => void): () => void {
  if (!window.mina) {
    return () => {};
  }

  window.mina.on('accountsChanged', handler);

  return () => {
    window.mina?.off('accountsChanged', handler);
  };
}

/**
 * 네트워크 변경 이벤트 리스너
 */
export function onNetworkChange(handler: (network: { chainId: string }) => void): () => void {
  if (!window.mina) {
    return () => {};
  }

  window.mina.on('chainChanged', handler);

  return () => {
    window.mina?.off('chainChanged', handler);
  };
}

/**
 * PublicKey 문자열을 o1js PublicKey로 변환
 */
export function toPublicKey(address: string): PublicKey {
  return PublicKey.fromBase58(address);
}

/**
 * Field 변환 헬퍼
 */
export function toField(value: string | number | bigint): Field {
  return Field(value);
}

/**
 * UInt64 변환 헬퍼
 */
export function toUInt64(value: string | number | bigint): UInt64 {
  return UInt64.from(value);
}
