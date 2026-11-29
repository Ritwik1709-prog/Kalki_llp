import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { getPartnerMe, loginPartner } from "../lib/api";
import type { LoginPayload, PartnerIdentity } from "../types/kalki";

const TOKEN_STORAGE_KEY = "kalki_partner_token";

interface PartnerAuthContextValue {
  partner: PartnerIdentity | null;
  token: string | null;
  isAuthenticated: boolean;
  loading: boolean;
  login: (payload: LoginPayload) => Promise<PartnerIdentity>;
  logout: () => void;
  authModalOpen: boolean;
  openAuthModal: () => void;
  closeAuthModal: () => void;
}

const PartnerAuthContext = createContext<PartnerAuthContextValue | null>(null);

function readStoredToken(): string | null {
  try {
    return window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredToken(token: string | null): void {
  try {
    if (token) {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage unavailability in restricted contexts.
  }
}

export function PartnerAuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => readStoredToken());
  const [partner, setPartner] = useState<PartnerIdentity | null>(null);
  const [loading, setLoading] = useState<boolean>(() => Boolean(readStoredToken()));
  const [authModalOpen, setAuthModalOpen] = useState(false);

  useEffect(() => {
    const stored = readStoredToken();
    if (!stored) {
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    let active = true;
    setLoading(true);

    getPartnerMe(stored, controller.signal)
      .then((identity) => {
        if (!active) return;
        setToken(stored);
        setPartner(identity);
      })
      .catch(() => {
        if (!active) return;
        writeStoredToken(null);
        setToken(null);
        setPartner(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  const login = useCallback(async (payload: LoginPayload) => {
    const response = await loginPartner(payload);
    writeStoredToken(response.access_token);
    setToken(response.access_token);
    setPartner(response.partner);
    setAuthModalOpen(false);
    return response.partner;
  }, []);

  const logout = useCallback(() => {
    writeStoredToken(null);
    setToken(null);
    setPartner(null);
  }, []);

  const openAuthModal = useCallback(() => setAuthModalOpen(true), []);
  const closeAuthModal = useCallback(() => setAuthModalOpen(false), []);

  return (
    <PartnerAuthContext.Provider
      value={{
        partner,
        token,
        isAuthenticated: Boolean(partner && token),
        loading,
        login,
        logout,
        authModalOpen,
        openAuthModal,
        closeAuthModal,
      }}
    >
      {children}
    </PartnerAuthContext.Provider>
  );
}

export function usePartnerAuth(): PartnerAuthContextValue {
  const ctx = useContext(PartnerAuthContext);
  if (!ctx) {
    throw new Error("usePartnerAuth must be used inside PartnerAuthProvider");
  }
  return ctx;
}
