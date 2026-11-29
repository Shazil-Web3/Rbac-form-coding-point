import React, { createContext, useState, useContext, useEffect } from 'react';
import axios from 'axios';
import type { AxiosError } from 'axios';
import apiClient, { API_BASE_URL } from '../api/apiClient';
import type { AuthUser, CurrentUserResponse, StoredAuthTokens } from '../types';

axios.defaults.baseURL = API_BASE_URL;

/** What useAuth() gives to components. */
export interface AuthContextValue {
  /** The logged-in user (with the development-only mock override applied on top). */
  user: AuthUser | null;
  tokens: StoredAuthTokens | null;
  loading: boolean;
  setAuthTokens: (newTokens: StoredAuthTokens | null) => void;
  setUserData: (userData: AuthUser | null) => void;
  clearAuth: () => void;
  logout: () => Promise<void>;
  isAuthenticated: boolean;
  /** The really logged-in user, WITHOUT the development-only mock override. */
  realUser: AuthUser | null;
  mockUserOverride: AuthUser | null;
  setMockUserOverride: (userData: AuthUser | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const isDev = process.env.NODE_ENV === 'development';
  const [user, setUser] = useState<AuthUser | null>(null);
  // Who is really logged in. With an active "Permissions Actor" the normal /api/users/me answer is the ACTOR, so the
  // real user is asked for separately (without the actor headers).
  const [realUser, setRealUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [tokens, setTokens] = useState<StoredAuthTokens | null>(() => {
    // Initialize tokens from localStorage if available
    const savedTokens = localStorage.getItem('auth_tokens');
    return savedTokens ? JSON.parse(savedTokens) : null;
  });

  // Mock user override state strictly allowed ONLY in development
  const [mockUser, setMockUser] = useState<AuthUser | null>(() => {
    if (!isDev) {
      try {
        localStorage.removeItem('mock_user_override');
      } catch (e) {}
      return null;
    }
    const saved = localStorage.getItem('mock_user_override');
    return saved ? JSON.parse(saved) : null;
  });

  const setMockUserOverride = (userData: AuthUser | null) => {
    if (!isDev) return;
    setMockUser(userData);
    if (userData) {
      localStorage.setItem('mock_user_override', JSON.stringify(userData));
    } else {
      localStorage.removeItem('mock_user_override');
    }
  };

  // Set up request interceptor for default global axios to attach bearer token
  useEffect(() => {
    const requestInterceptor = axios.interceptors.request.use(
      (config) => {
        if (tokens?.accessToken) {
          config.headers.Authorization = `Bearer ${tokens.accessToken}`;
        }
        return config;
      },
      (error) => Promise.reject(error)
    );

    return () => {
      axios.interceptors.request.eject(requestInterceptor);
    };
  }, [tokens]);

  // Check auth status on initial load using apiClient
  useEffect(() => {
    const validateSession = async () => {
      if (tokens?.accessToken) {
        try {
          const response = await apiClient.get<CurrentUserResponse>('/api/users/me');
          setUser(response.data);
          let loggedInUser: AuthUser | null = response.data;
          if (localStorage.getItem('mock_user_override')) {
            try {
              const realResponse = await apiClient.get<CurrentUserResponse>('/api/users/me', { headers: { 'X-Skip-Mock-User': '1' } });
              loggedInUser = realResponse.data;
            } catch (error) {
              // keep the actor's answer: the dropdown then just shows the actor
            }
          }
          setRealUser(loggedInUser);
        } catch (error) {
          if ((error as AxiosError).response?.status === 401) {
            clearAuth();
          }
        } finally {
          setLoading(false);
        }
      } else {
        setLoading(false);
      }
    };

    validateSession();
    // Asked again whenever the Permissions Actor changes: /api/users/me answers as the actor, so without this the
    // old actor's data (name, id, role) stays in `user` after switching, and new comments/templates get the wrong author.
  }, [tokens, mockUser?.id]);

  // The actor is stored in localStorage, which all tabs share: follow a change made in another tab too.
  useEffect(() => {
    if (!isDev) return;
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== 'mock_user_override') return;
      try {
        setMockUser(event.newValue ? JSON.parse(event.newValue) : null);
      } catch (e) {
        setMockUser(null);
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [isDev]);

  // Save tokens to localStorage whenever they change
  useEffect(() => {
    if (tokens) {
      localStorage.setItem('auth_tokens', JSON.stringify(tokens));
    } else {
      localStorage.removeItem('auth_tokens');
    }
  }, [tokens]);

  // Sync state with events from central apiClient singleton
  useEffect(() => {
    const handleTokensChanged = (event: Event) => {
      const { detail } = event as CustomEvent<StoredAuthTokens | null>;
      if (detail) {
        setTokens(detail);
      }
    };
    const handleLogout = () => {
      clearAuth();
    };

    window.addEventListener('auth_tokens_changed', handleTokensChanged);
    window.addEventListener('auth_logout', handleLogout);

    return () => {
      window.removeEventListener('auth_tokens_changed', handleTokensChanged);
      window.removeEventListener('auth_logout', handleLogout);
    };
  }, []);

  const setAuthTokens = (newTokens: StoredAuthTokens | null) => {
    setTokens(newTokens);
  };

  const setUserData = (userData: AuthUser | null) => {
    setUser(userData);
    setRealUser(userData);
  };

  const clearAuth = () => {
    setTokens(null);
    setUser(null);
    setRealUser(null);
    setMockUser(null);
    try {
      localStorage.removeItem('mock_user_override');
      localStorage.removeItem('auth_tokens');
    } catch (e) {}
    setLoading(false);
  };

  const logout = async (): Promise<void> => {
    try {
      if (tokens?.refreshToken) {
        // Invalidate the refresh token on the server
        await apiClient.post('/api/auth/logout', { refreshToken: tokens.refreshToken });
      }
    } catch (error) {
      console.error('Logout error:', error);
    } finally {
      clearAuth();
    }
  };

  // Effective user: mock override only active in development when a real authenticated user exists
  const effectiveUser = (isDev && user && mockUser) ? { ...user, ...mockUser } : user;

  return (
    <AuthContext.Provider 
      value={{ 
        user: effectiveUser, 
        tokens, 
        loading, 
        setAuthTokens, 
        setUserData, 
        clearAuth, 
        logout,
        isAuthenticated: !!user,
        realUser,
        mockUserOverride: isDev ? mockUser : null,
        setMockUserOverride: isDev ? setMockUserOverride : () => {}
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};