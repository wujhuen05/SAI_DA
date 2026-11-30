import { createContext, useContext } from 'react';

export const AuthContext = createContext(null);
export const ProjectContext = createContext(null);
export const useAuth = () => useContext(AuthContext);
export const useProjects = () => useContext(ProjectContext);
export const projectRoles = { owner: '소유자', admin: '관리자', member: '팀원' };
