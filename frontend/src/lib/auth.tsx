import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { fetchCurrentUser, loginUser, registerUser, type AuthUser } from "@/api";

const TOKEN_KEY = "incident-investigator:auth-token";
const USER_KEY = "incident-investigator:auth-user";

export function getAuthToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function getAuthUsername(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthUser;
    return parsed?.username || null;
  } catch {
    return null;
  }
}

interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function persistSession(token: string | null, user: AuthUser | null) {
  if (typeof window === "undefined") return;
  try {
    if (token && user) {
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(USER_KEY, JSON.stringify(user));
    } else {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const storedToken = getAuthToken();
    const storedRawUser = typeof window !== "undefined" ? localStorage.getItem(USER_KEY) : null;
    if (!storedToken) {
      setLoading(false);
      return;
    }

    if (storedRawUser) {
      try {
        setUser(JSON.parse(storedRawUser) as AuthUser);
        setToken(storedToken);
      } catch {
        // ignore parse error
      }
    }

    fetchCurrentUser(storedToken)
      .then((verifiedUser) => {
        setUser(verifiedUser);
        setToken(storedToken);
        persistSession(storedToken, verifiedUser);
      })
      .catch(() => {
        setUser(null);
        setToken(null);
        persistSession(null, null);
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const res = await loginUser(username, password);
    setToken(res.access_token);
    setUser(res.user);
    persistSession(res.access_token, res.user);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("investigations-updated"));
    }
  }, []);

  const register = useCallback(async (username: string, password: string) => {
    const res = await registerUser(username, password);
    setToken(res.access_token);
    setUser(res.user);
    persistSession(res.access_token, res.user);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("investigations-updated"));
    }
  }, []);

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    persistSession(null, null);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("investigations-updated"));
    }
  }, []);

  return (
    <AuthContext.Provider value={{ user, token, loading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
