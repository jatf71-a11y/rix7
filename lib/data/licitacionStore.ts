import { createServiceRoleClient, isServiceRoleConfigured } from '@/lib/supabase/admin';
import { SOLICITUD_COLUMNS, rowToSolicitud, type Solicitud } from './solicitudes';
import {
  isRondaAbierta,
  normalizePropuestaInput,
  publicPropertyData,
  readLicitacionRound,
  selectInvitablePartners,
  type CandidatePartner,
  type LicitacionRound,
  type PropuestaLicitacionStatus,
  type PublicPropertyData,
} from './licitacion';

/**
 * Persistencia de la licitación: invitaciones y propuestas.
 *
 * Todas las funciones usan la clave de servicio porque las dos tablas nuevas
 * están cerradas por RLS: el socio entra por su API (con la sesión y su
 * `partner_id`) y el equipo por las rutas de administración. Sin Supabase con
 * clave de servicio no hay licitación: se devuelve vacío o error explícito, sin
 * fingir que se guardó.
 */

export interface LicitacionInvitacion {
  id: string;
  solicitudId: string;
  partnerId: string;
  partnerName: string;
  partnerEmail: string | null;
  status: 'invitada' | 'propuesta' | 'adjudicada' | 'no_adjudicada';
  invitedAt: string;
  expiresAt: string;
  respondedAt: string | null;
}

export interface LicitacionPropuesta {
  id: string;
  solicitudId: string;
  partnerId: string;
  partnerName: string;
  commissionPct: number;
  estimatedDays: number;
  suggestedPrice: number | null;
  workPlan: string;
  note: string | null;
  status: PropuestaLicitacionStatus;
  createdAt: string;
  updatedAt: string;
}

export interface EligiblePartner {
  partnerId: string;
  name: string;
  email: string;
}

interface InvitacionRow {
  id: string;
  solicitud_id: string;
  partner_id: string;
  status: string;
  invited_at: string;
  expires_at: string;
  responded_at: string | null;
}

interface PropuestaRow {
  id: string;
  solicitud_id: string;
  partner_id: string;
  commission_pct: number | string;
  estimated_days: number | string;
  suggested_price: number | string | null;
  work_plan: string;
  note: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

function num(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function optNum(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function isInvitacionStatus(value: string): value is LicitacionInvitacion['status'] {
  return (
    value === 'invitada' ||
    value === 'propuesta' ||
    value === 'adjudicada' ||
    value === 'no_adjudicada'
  );
}

function isPropuestaStatus(value: string): value is PropuestaLicitacionStatus {
  return value === 'recibida' || value === 'adjudicada' || value === 'no_adjudicada';
}

async function partnerNames(
  ids: string[]
): Promise<Map<string, { name: string; email: string | null }>> {
  const map = new Map<string, { name: string; email: string | null }>();
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (unique.length === 0) return map;
  const supabase = createServiceRoleClient();
  const { data } = await supabase
    .from('partners')
    .select('id, name, contact_email')
    .in('id', unique);
  for (const row of (data ?? []) as { id: string; name: string; contact_email: string | null }[]) {
    map.set(row.id, { name: row.name, email: row.contact_email || null });
  }
  return map;
}

/**
 * Corredoras que pueden ser invitadas a una propiedad de esta región:
 * Operando, panel habilitado, no morosas y con cobertura en la región.
 */
export async function listEligiblePartners(region: string): Promise<EligiblePartner[]> {
  if (!isServiceRoleConfigured()) return [];
  try {
    const supabase = createServiceRoleClient();
    const [appsResult, partnersResult] = await Promise.all([
      supabase
        .from('kyb_applications')
        .select('partner_id, legal_name, email, coverage, regions, status, panel_enabled')
        .eq('status', 'Operando')
        .eq('panel_enabled', true)
        .not('partner_id', 'is', null)
        .limit(1000),
      supabase.from('partners').select('id, name, contact_email, moroso').limit(2000),
    ]);
    if (appsResult.error) return [];

    const partners = new Map(
      ((partnersResult.data ?? []) as {
        id: string;
        name: string;
        contact_email: string | null;
        moroso: boolean | null;
      }[]).map((row) => [row.id, row])
    );
    const morosoIds = new Set(
      Array.from(partners.values())
        .filter((row) => !!row.moroso)
        .map((row) => row.id)
    );

    const candidates: (CandidatePartner & { email: string })[] = (
      (appsResult.data ?? []) as {
        partner_id: string | null;
        legal_name: string;
        email: string;
        coverage: string | null;
        regions: string[] | null;
        status: string;
        panel_enabled: boolean;
      }[]
    )
      .filter((row) => !!row.partner_id)
      .map((row) => {
        const partner = partners.get(row.partner_id as string);
        return {
          partnerId: row.partner_id as string,
          name: partner?.name || row.legal_name,
          email: partner?.contact_email || row.email,
          coverage: row.coverage,
          regions: row.regions,
          status: row.status,
          panelEnabled: !!row.panel_enabled,
        };
      });

    return selectInvitablePartners(candidates, { region, morosoIds }).map((item) => ({
      partnerId: item.partnerId,
      name: item.name,
      email: item.email,
    }));
  } catch {
    return [];
  }
}

export interface CreateInvitacionesResult {
  ok: boolean;
  invitaciones: LicitacionInvitacion[];
  error?: string;
}

/** Crea las invitaciones de una ronda (sin duplicar por solicitud y corredora). */
export async function createInvitaciones(
  solicitudId: string,
  partners: EligiblePartner[],
  expiresAt: string
): Promise<CreateInvitacionesResult> {
  if (!isServiceRoleConfigured()) {
    return { ok: false, invitaciones: [], error: 'Supabase no está configurado.' };
  }
  if (partners.length === 0) return { ok: true, invitaciones: [] };
  try {
    const supabase = createServiceRoleClient();
    const { error } = await supabase.from('solicitud_invitaciones').upsert(
      partners.map((partner) => ({
        solicitud_id: solicitudId,
        partner_id: partner.partnerId,
        expires_at: expiresAt,
      })),
      { onConflict: 'solicitud_id,partner_id', ignoreDuplicates: true }
    );
    if (error) return { ok: false, invitaciones: [], error: error.message };
    return { ok: true, invitaciones: await listInvitaciones(solicitudId) };
  } catch (error) {
    return {
      ok: false,
      invitaciones: [],
      error: error instanceof Error ? error.message : 'Error inesperado al invitar.',
    };
  }
}

export async function listInvitaciones(solicitudId: string): Promise<LicitacionInvitacion[]> {
  if (!isServiceRoleConfigured()) return [];
  try {
    const supabase = createServiceRoleClient();
    const { data, error } = await supabase
      .from('solicitud_invitaciones')
      .select('id, solicitud_id, partner_id, status, invited_at, expires_at, responded_at')
      .eq('solicitud_id', solicitudId)
      .order('invited_at', { ascending: true });
    if (error || !data) return [];
    const rows = data as InvitacionRow[];
    const names = await partnerNames(rows.map((row) => row.partner_id));
    return rows.map((row) => ({
      id: row.id,
      solicitudId: row.solicitud_id,
      partnerId: row.partner_id,
      partnerName: names.get(row.partner_id)?.name ?? row.partner_id,
      partnerEmail: names.get(row.partner_id)?.email ?? null,
      status: isInvitacionStatus(row.status) ? row.status : 'invitada',
      invitedAt: row.invited_at,
      expiresAt: row.expires_at,
      respondedAt: row.responded_at,
    }));
  } catch {
    return [];
  }
}

/** Invita a una corredora concreta, si es elegible y la ronda tiene cupo. */
export async function addInvitacion(input: {
  solicitudId: string;
  partnerId: string;
  region: string;
  expiresAt: string;
  cupo: number;
}): Promise<{ ok: true; invitacion: LicitacionInvitacion } | { ok: false; error: string; status: number }> {
  const eligible = await listEligiblePartners(input.region);
  const partner = eligible.find((item) => item.partnerId === input.partnerId);
  if (!partner) {
    return {
      ok: false,
      status: 400,
      error: 'La corredora indicada no está activa o no opera en la región de la propiedad.',
    };
  }
  const current = await listInvitaciones(input.solicitudId);
  if (current.some((item) => item.partnerId === input.partnerId)) {
    return { ok: false, status: 409, error: 'Esa corredora ya está invitada.' };
  }
  if (current.length >= input.cupo) {
    return {
      ok: false,
      status: 409,
      error: `La ronda ya tiene el cupo completo (${input.cupo} corredoras). Quita una invitación para agregar otra.`,
    };
  }
  const created = await createInvitaciones(input.solicitudId, [partner], input.expiresAt);
  if (!created.ok) return { ok: false, status: 500, error: created.error ?? 'No se pudo invitar.' };
  const invitacion = created.invitaciones.find((item) => item.partnerId === input.partnerId);
  if (!invitacion) return { ok: false, status: 500, error: 'No se pudo invitar.' };
  return { ok: true, invitacion };
}

/** Quita una invitación sin propuesta recibida. */
export async function removeInvitacion(
  solicitudId: string,
  partnerId: string
): Promise<{ ok: boolean; error?: string; status?: number }> {
  if (!isServiceRoleConfigured()) return { ok: false, status: 500, error: 'Supabase no está configurado.' };
  try {
    const supabase = createServiceRoleClient();
    const { count } = await supabase
      .from('solicitud_propuestas')
      .select('id', { count: 'exact', head: true })
      .eq('solicitud_id', solicitudId)
      .eq('partner_id', partnerId);
    if ((count ?? 0) > 0) {
      return { ok: false, status: 409, error: 'No se puede quitar: la corredora ya envió una propuesta.' };
    }
    const { error } = await supabase
      .from('solicitud_invitaciones')
      .delete()
      .eq('solicitud_id', solicitudId)
      .eq('partner_id', partnerId);
    if (error) return { ok: false, status: 500, error: error.message };
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      status: 500,
      error: error instanceof Error ? error.message : 'No se pudo quitar la invitación.',
    };
  }
}

export async function listPropuestas(solicitudId: string): Promise<LicitacionPropuesta[]> {
  if (!isServiceRoleConfigured()) return [];
  try {
    const supabase = createServiceRoleClient();
    const { data, error } = await supabase
      .from('solicitud_propuestas')
      .select(
        'id, solicitud_id, partner_id, commission_pct, estimated_days, suggested_price, work_plan, note, status, created_at, updated_at'
      )
      .eq('solicitud_id', solicitudId)
      .order('created_at', { ascending: true });
    if (error || !data) return [];
    const rows = data as PropuestaRow[];
    const names = await partnerNames(rows.map((row) => row.partner_id));
    return rows.map((row) => ({
      id: row.id,
      solicitudId: row.solicitud_id,
      partnerId: row.partner_id,
      partnerName: names.get(row.partner_id)?.name ?? row.partner_id,
      commissionPct: num(row.commission_pct),
      estimatedDays: num(row.estimated_days),
      suggestedPrice: optNum(row.suggested_price),
      workPlan: row.work_plan,
      note: row.note,
      status: isPropuestaStatus(row.status) ? row.status : 'recibida',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  } catch {
    return [];
  }
}

export interface PartnerOportunidad {
  solicitudId: string;
  invitationId: string;
  invitationStatus: LicitacionInvitacion['status'];
  invitedAt: string;
  expiresAt: string;
  round: LicitacionRound | null;
  /** true = se pueden recibir o editar propuestas ahora mismo. */
  open: boolean;
  closedReason: string | null;
  property: PublicPropertyData;
  myProposal: LicitacionPropuesta | null;
}

async function getSolicitudService(id: string): Promise<Solicitud | null> {
  if (!isServiceRoleConfigured()) return null;
  try {
    const supabase = createServiceRoleClient();
    const { data, error } = await supabase
      .from('solicitudes')
      .select(SOLICITUD_COLUMNS)
      .eq('id', id)
      .maybeSingle();
    if (error || !data) return null;
    return rowToSolicitud(data as Parameters<typeof rowToSolicitud>[0]);
  } catch {
    return null;
  }
}

/** Oportunidades de una corredora: sus invitaciones con datos generales. */
export async function listOportunidades(partnerId: string): Promise<PartnerOportunidad[]> {
  if (!isServiceRoleConfigured()) return [];
  try {
    const supabase = createServiceRoleClient();
    const { data, error } = await supabase
      .from('solicitud_invitaciones')
      .select('id, solicitud_id, partner_id, status, invited_at, expires_at, responded_at')
      .eq('partner_id', partnerId)
      .order('invited_at', { ascending: false })
      .limit(200);
    if (error || !data) return [];
    const invitations = data as InvitacionRow[];
    if (invitations.length === 0) return [];

    const ids = invitations.map((row) => row.solicitud_id);
    const [solicitudesResult, propuestasResult] = await Promise.all([
      supabase.from('solicitudes').select(SOLICITUD_COLUMNS).in('id', ids),
      supabase
        .from('solicitud_propuestas')
        .select(
          'id, solicitud_id, partner_id, commission_pct, estimated_days, suggested_price, work_plan, note, status, created_at, updated_at'
        )
        .eq('partner_id', partnerId)
        .in('solicitud_id', ids),
    ]);

    const solicitudes = new Map(
      ((solicitudesResult.data ?? []) as Parameters<typeof rowToSolicitud>[0][])
        .map(rowToSolicitud)
        .filter((solicitud) => solicitud.kind === 'propuestas')
        .map((solicitud) => [solicitud.id, solicitud])
    );
    const mine = new Map(
      ((propuestasResult.data ?? []) as PropuestaRow[]).map((row) => [row.solicitud_id, row])
    );

    const now = new Date();
    const items: PartnerOportunidad[] = [];
    for (const inv of invitations) {
      const solicitud = solicitudes.get(inv.solicitud_id);
      if (!solicitud) continue;
      // Los pedidos rechazados no se muestran; los adjudicados y cerrados sí,
      // para que la corredora vea en qué quedó su propuesta.
      if (solicitud.status === 'Rechazada' || solicitud.status === 'Recibida' || solicitud.status === 'En_Revision') {
        continue;
      }
      const round = readLicitacionRound(solicitud.payload);
      const open = isRondaAbierta(round, solicitud.status, now);
      const row = mine.get(inv.solicitud_id);
      const expired = !!round && now.getTime() > Date.parse(round.cierraAt);
      const closedReason = open
        ? null
        : solicitud.status === 'Adjudicada'
          ? 'La propiedad ya fue adjudicada.'
          : solicitud.status === 'Cerrada'
            ? 'El propietario cerró la solicitud.'
            : expired
              ? 'El plazo para enviar propuestas terminó.'
              : 'La ronda no está abierta.';

      items.push({
        solicitudId: solicitud.id,
        invitationId: inv.id,
        invitationStatus: isInvitacionStatus(inv.status) ? inv.status : 'invitada',
        invitedAt: inv.invited_at,
        expiresAt: inv.expires_at,
        round,
        open,
        closedReason,
        property: publicPropertyData(solicitud.payload),
        myProposal: row
          ? {
              id: row.id,
              solicitudId: row.solicitud_id,
              partnerId: row.partner_id,
              partnerName: '',
              commissionPct: num(row.commission_pct),
              estimatedDays: num(row.estimated_days),
              suggestedPrice: optNum(row.suggested_price),
              workPlan: row.work_plan,
              note: row.note,
              status: isPropuestaStatus(row.status) ? row.status : 'recibida',
              createdAt: row.created_at,
              updatedAt: row.updated_at,
            }
          : null,
      });
    }
    return items;
  } catch {
    return [];
  }
}

export type SubmitPropuestaResult =
  | { ok: true; propuesta: LicitacionPropuesta; persisted: true; firstProposal: boolean }
  | { ok: false; error: string; status: number };

/** Envía o actualiza la propuesta de la corredora para una solicitud invitada. */
export async function submitPropuesta(
  partnerId: string,
  solicitudId: string,
  rawInput: {
    commission_pct?: unknown;
    estimated_days?: unknown;
    suggested_price?: unknown;
    work_plan?: unknown;
    note?: unknown;
  }
): Promise<SubmitPropuestaResult> {
  const normalized = normalizePropuestaInput(rawInput);
  if (!normalized.ok) return { ok: false, error: normalized.error, status: 400 };
  if (!isServiceRoleConfigured()) {
    return { ok: false, error: 'Supabase no está configurado.', status: 500 };
  }

  try {
    const supabase = createServiceRoleClient();
    const { data: invData, error: invError } = await supabase
      .from('solicitud_invitaciones')
      .select('id, solicitud_id, partner_id, status, expires_at')
      .eq('solicitud_id', solicitudId)
      .eq('partner_id', partnerId)
      .maybeSingle();
    if (invError) return { ok: false, error: invError.message, status: 500 };
    if (!invData) {
      return { ok: false, error: 'No tienes una invitación para esta propiedad.', status: 404 };
    }

    const solicitud = await getSolicitudService(solicitudId);
    if (!solicitud || solicitud.kind !== 'propuestas') {
      return { ok: false, error: 'La solicitud no existe.', status: 404 };
    }
    if (solicitud.status !== 'Publicada' && solicitud.status !== 'Con_Propuestas') {
      return { ok: false, error: 'La ronda de propuestas ya está cerrada.', status: 409 };
    }
    const round = readLicitacionRound(solicitud.payload);
    if (!round || !isRondaAbierta(round, solicitud.status)) {
      return { ok: false, error: 'El plazo para enviar propuestas terminó.', status: 409 };
    }

    const now = new Date().toISOString();
    const { data: existing, error: existingError } = await supabase
      .from('solicitud_propuestas')
      .select('id, status')
      .eq('solicitud_id', solicitudId)
      .eq('partner_id', partnerId)
      .maybeSingle();
    if (existingError) return { ok: false, error: existingError.message, status: 500 };
    if (existing && (existing as { status: string }).status !== 'recibida') {
      return { ok: false, error: 'La propuesta ya fue resuelta y no se puede cambiar.', status: 409 };
    }

    const fields = {
      commission_pct: normalized.propuesta.commissionPct,
      estimated_days: normalized.propuesta.estimatedDays,
      suggested_price: normalized.propuesta.suggestedPrice,
      work_plan: normalized.propuesta.workPlan,
      note: normalized.propuesta.note,
      updated_at: now,
    };
    let saved: { id: string; created_at: string; updated_at: string } | null = null;
    if (existing) {
      const { data, error } = await supabase
        .from('solicitud_propuestas')
        .update(fields)
        .eq('id', (existing as { id: string }).id)
        .eq('status', 'recibida')
        .select('id, created_at, updated_at')
        .maybeSingle();
      if (error) return { ok: false, error: error.message, status: 500 };
      if (!data) {
        return {
          ok: false,
          error: 'La propuesta ya fue resuelta y no se puede cambiar.',
          status: 409,
        };
      }
      saved = data as { id: string; created_at: string; updated_at: string };
    } else {
      const { data, error } = await supabase
        .from('solicitud_propuestas')
        .insert({ solicitud_id: solicitudId, partner_id: partnerId, ...fields })
        .select('id, created_at, updated_at')
        .single();
      if (error || !data) {
        if ((error as { code?: string } | null)?.code === '23505') {
          return { ok: false, error: 'Ya enviaste una propuesta para esta propiedad.', status: 409 };
        }
        return {
          ok: false,
          error: error?.message ?? 'No se pudo guardar la propuesta.',
          status: 500,
        };
      }
      saved = data as { id: string; created_at: string; updated_at: string };

      // Si la ronda se adjudicó o cerró mientras se guardaba la propuesta, se
      // retira la fila recién creada para no dejar una propuesta huérfana.
      const latest = await getSolicitudService(solicitudId);
      const stillOpen =
        latest?.kind === 'propuestas' &&
        isRondaAbierta(readLicitacionRound(latest.payload), latest.status);
      if (!stillOpen) {
        await supabase
          .from('solicitud_propuestas')
          .delete()
          .eq('id', saved.id)
          .eq('status', 'recibida');
        return { ok: false, error: 'La ronda de propuestas ya está cerrada.', status: 409 };
      }
    }

    if (invData.status === 'invitada') {
      await supabase
        .from('solicitud_invitaciones')
        .update({ status: 'propuesta', responded_at: now })
        .eq('solicitud_id', solicitudId)
        .eq('partner_id', partnerId)
        .eq('status', 'invitada');
    }

    let firstProposal = false;
    if (solicitud.status === 'Publicada') {
      const history = Array.isArray(solicitud.payload.propuestaStatusHistory)
        ? [...(solicitud.payload.propuestaStatusHistory as unknown[])]
        : [];
      history.push({ status: 'Con_Propuestas', at: now });
      const { error: statusError } = await supabase
        .from('solicitudes')
        .update({
          status: 'Con_Propuestas',
          payload: {
            ...solicitud.payload,
            propuestaStatusUpdatedAt: now,
            propuestaStatusHistory: history,
          },
        })
        .eq('id', solicitudId)
        .eq('status', 'Publicada');
      firstProposal = !statusError;
    }

    const names = await partnerNames([partnerId]);
    return {
      ok: true,
      persisted: true,
      firstProposal,
      propuesta: {
        id: (saved as { id: string }).id,
        solicitudId,
        partnerId,
        partnerName: names.get(partnerId)?.name ?? partnerId,
        commissionPct: normalized.propuesta.commissionPct,
        estimatedDays: normalized.propuesta.estimatedDays,
        suggestedPrice: normalized.propuesta.suggestedPrice,
        workPlan: normalized.propuesta.workPlan,
        note: normalized.propuesta.note,
        status: 'recibida',
        createdAt: (saved as { created_at: string }).created_at,
        updatedAt: (saved as { updated_at: string }).updated_at,
      },
    };
  } catch (error) {
    return {
      ok: false,
      status: 500,
      error: error instanceof Error ? error.message : 'Error inesperado al enviar la propuesta.',
    };
  }
}

export interface AdjudicacionResult {
  ok: boolean;
  solicitud?: Solicitud;
  propuesta?: LicitacionPropuesta;
  ganadora?: { partnerId: string; name: string; email: string | null };
  error?: string;
  status?: number;
}

/**
 * Adjudica una propuesta: la elige, descarta las demás y pasa la solicitud a
 * `Adjudicada`. El token de seguimiento solo se renueva si quien adjudica es el
 * equipo; desde el enlace del propietario se conserva el que ya tenía.
 */
export async function adjudicarPropuesta(input: {
  solicitudId: string;
  propuestaId: string;
  decidedBy: string;
  tokenHash?: string;
}): Promise<AdjudicacionResult> {
  if (!isServiceRoleConfigured()) {
    return { ok: false, status: 500, error: 'Supabase no está configurado.' };
  }
  try {
    const supabase = createServiceRoleClient();
    const solicitud = await getSolicitudService(input.solicitudId);
    if (!solicitud || solicitud.kind !== 'propuestas') {
      return { ok: false, status: 404, error: 'No encontramos esa solicitud.' };
    }
    if (solicitud.status !== 'Publicada' && solicitud.status !== 'Con_Propuestas') {
      return {
        ok: false,
        status: 409,
        error: 'Solo se puede adjudicar una solicitud publicada o con propuestas.',
      };
    }
    const propuestas = await listPropuestas(input.solicitudId);
    const target = propuestas.find((item) => item.id === input.propuestaId);
    if (!target) return { ok: false, status: 404, error: 'No encontramos esa propuesta.' };
    if (target.status !== 'recibida') {
      return { ok: false, status: 409, error: 'Esa propuesta ya fue resuelta.' };
    }

    const now = new Date().toISOString();
    const round = readLicitacionRound(solicitud.payload);
    if (!round) {
      return { ok: false, status: 409, error: 'La solicitud no tiene una ronda de propuestas abierta.' };
    }

    const history = Array.isArray(solicitud.payload.propuestaStatusHistory)
      ? [...(solicitud.payload.propuestaStatusHistory as unknown[])]
      : [];
    history.push({ status: 'Adjudicada', at: now, by: input.decidedBy });

    const nextPayload = {
      ...solicitud.payload,
      licitacion: {
        ...round,
        adjudicada: { propuestaId: target.id, partnerId: target.partnerId, at: now },
      },
      propuestaStatusUpdatedAt: now,
      propuestaStatusHistory: history,
      ...(input.tokenHash ? { propuestaStatusTokenHash: input.tokenHash } : {}),
    };

    // Se reclama la solicitud primero con un UPDATE condicional: si dos personas
    // adjudican a la vez, solo una pasa de estado y la otra recibe 409.
    const { data: updated, error: updateError } = await supabase
      .from('solicitudes')
      .update({ status: 'Adjudicada', payload: nextPayload })
      .eq('id', input.solicitudId)
      .in('status', ['Publicada', 'Con_Propuestas'])
      .select(SOLICITUD_COLUMNS)
      .maybeSingle();
    if (updateError) {
      return { ok: false, status: 500, error: updateError.message };
    }
    if (!updated) {
      const latest = await getSolicitudService(input.solicitudId);
      if (!latest) return { ok: false, status: 404, error: 'No encontramos esa solicitud.' };
      return {
        ok: false,
        status: 409,
        error: 'La solicitud ya fue adjudicada o cerrada.',
      };
    }

    const [p1, p2, i1, i2] = await Promise.all([
      supabase
        .from('solicitud_propuestas')
        .update({ status: 'no_adjudicada', updated_at: now })
        .eq('solicitud_id', input.solicitudId)
        .neq('id', input.propuestaId)
        .eq('status', 'recibida'),
      supabase
        .from('solicitud_propuestas')
        .update({ status: 'adjudicada', updated_at: now })
        .eq('id', input.propuestaId)
        .eq('status', 'recibida'),
      supabase
        .from('solicitud_invitaciones')
        .update({ status: 'no_adjudicada' })
        .eq('solicitud_id', input.solicitudId)
        .neq('partner_id', target.partnerId),
      supabase
        .from('solicitud_invitaciones')
        .update({ status: 'adjudicada' })
        .eq('solicitud_id', input.solicitudId)
        .eq('partner_id', target.partnerId),
    ]);
    const dbError = p1.error || p2.error || i1.error || i2.error;
    if (dbError) {
      // Si fallan las hijas, se devuelve la solicitud a su estado anterior para
      // no dejarla adjudicada sin la propuesta marcada.
      await supabase
        .from('solicitudes')
        .update({ status: solicitud.status, payload: solicitud.payload })
        .eq('id', input.solicitudId)
        .eq('status', 'Adjudicada');
      return { ok: false, status: 500, error: dbError.message };
    }

    const names = await partnerNames([target.partnerId]);
    return {
      ok: true,
      solicitud: rowToSolicitud(updated as Parameters<typeof rowToSolicitud>[0]),
      propuesta: { ...target, status: 'adjudicada', updatedAt: now },
      ganadora: {
        partnerId: target.partnerId,
        name: names.get(target.partnerId)?.name ?? target.partnerName,
        email: names.get(target.partnerId)?.email ?? null,
      },
    };
  } catch (error) {
    return {
      ok: false,
      status: 500,
      error: error instanceof Error ? error.message : 'Error inesperado al adjudicar.',
    };
  }
}

