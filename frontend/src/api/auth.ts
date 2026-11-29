import apiClient from './apiClient';
import type { LoginResponse } from '../types';

export const login = async (email: string, password: string) => {
  const response = await apiClient.post<LoginResponse>('/api/users/login', { email, password });
  return response.data;
};

export const registerOrganization = async (name: string, settings: object) => {
  const response = await apiClient.post('/api/organization/register', { name, settings });
  return response.data;
};

export const registerUser = async (userData: object) => {
  const response = await apiClient.post('/api/users/register', userData);
  return response.data;
};

export const logout = async (refreshToken: string) => {
  const response = await apiClient.post('/api/auth/logout', { refreshToken });
  return response.data;
};

export const refresh = async (refreshToken: string) => {
  const response = await apiClient.post('/api/auth/refresh', { refreshToken });
  return response.data;
};

export const verifyPassword = async (password: string) => {
  const response = await apiClient.post('/api/verify-password', { password });
  return response.data;
};

export const verifyInvitation = async (token: string) => {
  const response = await apiClient.get(`/api/invitations/verify/${token}`);
  return response.data;
};

export const registerInvited = async (token: string, firstName: string, lastName: string, password: string) => {
  const response = await apiClient.post('/api/invitations/register', {
    token,
    firstName,
    lastName,
    password,
  });
  return response.data;
};
