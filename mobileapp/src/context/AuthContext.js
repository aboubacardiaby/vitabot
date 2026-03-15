import React, { createContext, useContext, useState } from 'react';
import { api, setToken, clearToken } from '../api/client';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser]       = useState(null);
  const [loading, setLoading] = useState(false);

  async function login(username, password) {
    const data = await api.post('/auth/login', { username, password });
    setToken(data.access_token);
    const role = typeof data.role === 'string' ? data.role : String(data.role ?? '');
    setUser({ username, role, token: data.access_token });
    return data;
  }

  function logout() {
    clearToken();
    setUser(null);
  }

  return (
    <AuthContext.Provider value={{ user, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
