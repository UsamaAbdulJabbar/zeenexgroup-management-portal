import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import * as api from './api';

export const empKeys = {
  list: (f: api.EmployeeFilters, page: number) => ['employees', 'list', f, page] as const,
  one: (id: string) => ['employees', id] as const,
  cnic: (id: string) => ['employees', id, 'cnic'] as const,
  history: (id: string) => ['employees', id, 'history'] as const,
  perf: (id: string) => ['employees', id, 'performance'] as const,
  docs: (id: string) => ['employees', id, 'docs'] as const,
  departments: ['departments', 'lite'] as const,
};
export const PAGE_SIZE = 20;

export const useEmployees = (f: api.EmployeeFilters, page: number) =>
  useQuery({ queryKey: empKeys.list(f, page), queryFn: () => api.listEmployees(f, page, PAGE_SIZE), placeholderData: keepPreviousData });
export const useEmployee = (id?: string) => useQuery({ queryKey: empKeys.one(id ?? ''), queryFn: () => api.getEmployee(id!), enabled: !!id });
export const useCnic = (id: string | undefined, enabled: boolean) => useQuery({ queryKey: empKeys.cnic(id ?? ''), queryFn: () => api.getCnic(id!), enabled: !!id && enabled });
export const useDepartmentsLite = () => useQuery({ queryKey: empKeys.departments, queryFn: api.listDepartments, staleTime: 60_000 });
export const useHistory = (id?: string) => useQuery({ queryKey: empKeys.history(id ?? ''), queryFn: () => api.getHistory(id!), enabled: !!id });
export const usePerformance = (id?: string) => useQuery({ queryKey: empKeys.perf(id ?? ''), queryFn: () => api.getPerformance(id!), enabled: !!id });
export const useDocs = (id: string | undefined, enabled: boolean) => useQuery({ queryKey: empKeys.docs(id ?? ''), queryFn: () => api.listDocs(id!), enabled: !!id && enabled });
export const useSignedUrl = (path: string | null | undefined) =>
  useQuery({ queryKey: ['employee-file', path], queryFn: () => api.signedUrl(path!), enabled: !!path, staleTime: 50 * 60_000, retry: false });

export function useInvalidateEmployees() {
  const qc = useQueryClient();
  return () => { void qc.invalidateQueries({ queryKey: ['employees'] }); void qc.invalidateQueries({ queryKey: ['department-overview'] }); };
}
export function useSetStatus() {
  const inv = useInvalidateEmployees();
  return useMutation({ mutationFn: (p: { id: string; status: api.EmployeeStatus }) => api.setEmployeeStatus(p.id, p.status), onSuccess: inv });
}
export function useArchive() {
  const inv = useInvalidateEmployees();
  return useMutation({ mutationFn: (id: string) => api.archiveEmployee(id), onSuccess: inv });
}
