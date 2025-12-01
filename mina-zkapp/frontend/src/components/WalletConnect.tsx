'use client';

import { useState, useEffect } from 'react';
import {
  connectWallet,
  disconnectWallet,
  isWalletConnected,
  getConnectedAccount,
  onAccountChange,
} from '../lib/mina';
import { useAppStore } from '../lib/store';

/**
 * Auro Wallet 연결 컴포넌트
 */
export function WalletConnect() {
  const { wallet, setWallet, disconnectWallet: clearWallet } = useAppStore();
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 계정 변경 감지
  useEffect(() => {
    const unsubscribe = onAccountChange((accounts) => {
      if (accounts.length === 0) {
        clearWallet();
      } else {
        setWallet({ address: accounts[0], isConnected: true });
      }
    });

    return unsubscribe;
  }, [setWallet, clearWallet]);

  // 지갑 연결
  const handleConnect = async () => {
    setIsConnecting(true);
    setError(null);

    try {
      const address = await connectWallet();
      setWallet({ address, isConnected: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect');
    } finally {
      setIsConnecting(false);
    }
  };

  // 지갑 연결 해제
  const handleDisconnect = () => {
    disconnectWallet();
    clearWallet();
  };

  // 주소 축약
  const shortenAddress = (address: string) => {
    return `${address.slice(0, 6)}...${address.slice(-4)}`;
  };

  return (
    <div className="wallet-connect">
      {wallet.isConnected && wallet.address ? (
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2 bg-green-100 text-green-800 px-3 py-2 rounded-lg">
            <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
            <span className="font-mono text-sm">
              {shortenAddress(wallet.address)}
            </span>
          </div>
          <button
            onClick={handleDisconnect}
            className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800 hover:bg-gray-100 rounded-lg transition"
          >
            Disconnect
          </button>
        </div>
      ) : (
        <div className="flex flex-col items-end gap-2">
          <button
            onClick={handleConnect}
            disabled={isConnecting}
            className={`
              px-6 py-2.5 rounded-lg font-medium text-white
              ${isConnecting
                ? 'bg-gray-400 cursor-not-allowed'
                : 'bg-blue-600 hover:bg-blue-700'
              }
              transition
            `}
          >
            {isConnecting ? (
              <span className="flex items-center gap-2">
                <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                    fill="none"
                  />
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                  />
                </svg>
                Connecting...
              </span>
            ) : (
              'Connect Auro Wallet'
            )}
          </button>
          {error && (
            <p className="text-red-500 text-sm">{error}</p>
          )}
        </div>
      )}
    </div>
  );
}
