/**
 * Global State Store (Zustand)
 *
 * 애플리케이션 전역 상태 관리
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

// Types
interface CitizenCredential {
  commitment: string;
  secret: string; // 로컬에만 저장 (절대 서버로 전송 안 함)
  birthYear: number;
  district: number;
  verificationLevel: number;
  registeredAt: number;
  expiresAt: number;
}

interface WalletState {
  isConnected: boolean;
  address: string | null;
  network: 'mainnet' | 'devnet' | 'local';
}

interface UserState {
  isRegistered: boolean;
  credential: CitizenCredential | null;
}

interface AppState {
  // Wallet
  wallet: WalletState;
  setWallet: (wallet: Partial<WalletState>) => void;
  disconnectWallet: () => void;

  // User
  user: UserState;
  setUser: (user: Partial<UserState>) => void;
  setCredential: (credential: CitizenCredential | null) => void;
  clearUser: () => void;

  // UI
  isLoading: boolean;
  setLoading: (loading: boolean) => void;
  error: string | null;
  setError: (error: string | null) => void;

  // Contracts
  contracts: {
    zkId: string | null;
    zkVote: string | null;
    zkProposal: string | null;
    zkBudget: string | null;
    zkLegislation: string | null;
  };
  setContracts: (contracts: Partial<AppState['contracts']>) => void;
}

// Initial states
const initialWalletState: WalletState = {
  isConnected: false,
  address: null,
  network: 'devnet',
};

const initialUserState: UserState = {
  isRegistered: false,
  credential: null,
};

// Store
export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      // Wallet
      wallet: initialWalletState,
      setWallet: (wallet) =>
        set((state) => ({
          wallet: { ...state.wallet, ...wallet },
        })),
      disconnectWallet: () =>
        set({
          wallet: initialWalletState,
        }),

      // User
      user: initialUserState,
      setUser: (user) =>
        set((state) => ({
          user: { ...state.user, ...user },
        })),
      setCredential: (credential) =>
        set((state) => ({
          user: { ...state.user, credential, isRegistered: credential !== null },
        })),
      clearUser: () =>
        set({
          user: initialUserState,
        }),

      // UI
      isLoading: false,
      setLoading: (isLoading) => set({ isLoading }),
      error: null,
      setError: (error) => set({ error }),

      // Contracts
      contracts: {
        zkId: null,
        zkVote: null,
        zkProposal: null,
        zkBudget: null,
        zkLegislation: null,
      },
      setContracts: (contracts) =>
        set((state) => ({
          contracts: { ...state.contracts, ...contracts },
        })),
    }),
    {
      name: 'consul-democracy-storage',
      partialize: (state) => ({
        // 민감하지 않은 데이터만 저장
        wallet: {
          network: state.wallet.network,
        },
        user: {
          isRegistered: state.user.isRegistered,
          // credential은 별도로 암호화하여 저장해야 함
        },
        contracts: state.contracts,
      }),
    }
  )
);

// Selectors
export const useWallet = () => useAppStore((state) => state.wallet);
export const useUser = () => useAppStore((state) => state.user);
export const useLoading = () => useAppStore((state) => state.isLoading);
export const useError = () => useAppStore((state) => state.error);
export const useContracts = () => useAppStore((state) => state.contracts);

// Actions
export const useWalletActions = () => ({
  setWallet: useAppStore((state) => state.setWallet),
  disconnectWallet: useAppStore((state) => state.disconnectWallet),
});

export const useUserActions = () => ({
  setUser: useAppStore((state) => state.setUser),
  setCredential: useAppStore((state) => state.setCredential),
  clearUser: useAppStore((state) => state.clearUser),
});

export const useUIActions = () => ({
  setLoading: useAppStore((state) => state.setLoading),
  setError: useAppStore((state) => state.setError),
});
