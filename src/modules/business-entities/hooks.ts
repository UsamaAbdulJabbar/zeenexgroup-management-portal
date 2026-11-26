import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from './api';
import type { EntityFormValues } from '@/lib/validation/entity';
import type { EntityStatus } from '@/types/database';

export const useEntities = (enabled = true) =>
  useQuery({ queryKey: api.entityKeys.all, queryFn: api.listEntities, enabled, staleTime: 30_000 });

export const useEntity = (id: string | undefined) =>
  useQuery({ queryKey: api.entityKeys.detail(id ?? ''), queryFn: () => api.getEntity(id!), enabled: !!id });

export const useCurrencies = () =>
  useQuery({ queryKey: api.entityKeys.currencies, queryFn: api.listCurrencies, staleTime: 5 * 60_000 });

export const useSettingsHistory = (id: string | undefined) =>
  useQuery({ queryKey: api.entityKeys.history(id ?? ''), queryFn: () => api.getSettingsHistory(id!), enabled: !!id });

export const useIntegrations = (id: string | undefined) =>
  useQuery({ queryKey: api.entityKeys.integrations(id ?? ''), queryFn: () => api.getIntegrations(id!), enabled: !!id });

export const useEntityPerformance = (from: string, to: string) =>
  useQuery({ queryKey: api.entityKeys.performance(from, to), queryFn: () => api.getEntityPerformance(from, to) });

export function useSaveEntity(id: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: EntityFormValues) => api.saveEntity(id, v),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: api.entityKeys.all }); },
  });
}

export function useSetEntityStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: { id: string; status: EntityStatus }) => api.setEntityStatus(p.id, p.status),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: api.entityKeys.all }); },
  });
}
