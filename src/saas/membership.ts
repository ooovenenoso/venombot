import {
  getAvailableVenomServerSlots,
  getVenomServerSlot,
  getVenomSubscription,
  type VenomMembershipStatus,
  type VenomSubscription,
} from '../db/repositories/venom-saas.js';

export type VenomEntitlementMode = 'off' | 'observe' | 'enforce';
export type VenomAccessAction = 'read' | 'operate' | 'provision' | 'background' | 'billing';

export type VenomAccessReason =
  | 'mode_off'
  | 'internal'
  | 'active'
  | 'billing_only'
  | 'membership_missing'
  | 'membership_pending'
  | 'membership_banned'
  | 'membership_restricted'
  | 'past_due_no_provisioning'
  | 'slot_limit_reached'
  | 'server_slot_missing'
  | 'server_slot_inactive';

export type VenomAccessDecision = {
  permitted: boolean;
  reason: VenomAccessReason;
  membershipStatus: VenomMembershipStatus | null;
  subscription: VenomSubscription | null;
  availableSlots: number | null;
  serverSlotStatus: string | null;
};

export type VenomGateResult = VenomAccessDecision & {
  allowed: boolean;
  mode: VenomEntitlementMode;
  wouldDeny: boolean;
};

export type VenomAccessRequest = {
  guildId: string;
  serverId?: string | null;
  action: VenomAccessAction;
};

const activeMembership = (status: VenomMembershipStatus): boolean =>
  status === 'active' || status === 'trialing' || status === 'past_due';

export function evaluateVenomAccess(request: VenomAccessRequest): VenomAccessDecision {
  const subscription = getVenomSubscription(request.guildId);
  if (!subscription) {
    return {
      permitted: false,
      reason: 'membership_missing',
      membershipStatus: null,
      subscription: null,
      availableSlots: 0,
      serverSlotStatus: null,
    };
  }

  const status = subscription.membershipStatus;
  const availableSlots = getAvailableVenomServerSlots(request.guildId);

  if (status === 'internal') {
    return {
      permitted: true,
      reason: 'internal',
      membershipStatus: status,
      subscription,
      availableSlots,
      serverSlotStatus: request.serverId
        ? getVenomServerSlot(request.guildId, request.serverId)?.status ?? null
        : null,
    };
  }

  if (status === 'banned') {
    return {
      permitted: false,
      reason: 'membership_banned',
      membershipStatus: status,
      subscription,
      availableSlots,
      serverSlotStatus: null,
    };
  }

  if (request.action === 'billing') {
    return {
      permitted: true,
      reason: 'billing_only',
      membershipStatus: status,
      subscription,
      availableSlots,
      serverSlotStatus: null,
    };
  }

  if (status === 'pending') {
    return {
      permitted: false,
      reason: 'membership_pending',
      membershipStatus: status,
      subscription,
      availableSlots,
      serverSlotStatus: null,
    };
  }

  if (!activeMembership(status)) {
    const readAllowed = request.action === 'read' && ['grace', 'suspended', 'cancelled'].includes(status);
    return {
      permitted: readAllowed,
      reason: readAllowed ? 'billing_only' : 'membership_restricted',
      membershipStatus: status,
      subscription,
      availableSlots,
      serverSlotStatus: null,
    };
  }

  if (request.action === 'provision') {
    if (status === 'past_due') {
      return {
        permitted: false,
        reason: 'past_due_no_provisioning',
        membershipStatus: status,
        subscription,
        availableSlots,
        serverSlotStatus: null,
      };
    }
    if (availableSlots !== null && availableSlots <= 0) {
      return {
        permitted: false,
        reason: 'slot_limit_reached',
        membershipStatus: status,
        subscription,
        availableSlots,
        serverSlotStatus: null,
      };
    }
    return {
      permitted: true,
      reason: 'active',
      membershipStatus: status,
      subscription,
      availableSlots,
      serverSlotStatus: null,
    };
  }

  if (request.serverId && (request.action === 'operate' || request.action === 'background')) {
    const slot = getVenomServerSlot(request.guildId, request.serverId);
    if (!slot) {
      return {
        permitted: false,
        reason: 'server_slot_missing',
        membershipStatus: status,
        subscription,
        availableSlots,
        serverSlotStatus: null,
      };
    }
    if (slot.status !== 'active') {
      return {
        permitted: false,
        reason: 'server_slot_inactive',
        membershipStatus: status,
        subscription,
        availableSlots,
        serverSlotStatus: slot.status,
      };
    }
  }

  return {
    permitted: true,
    reason: 'active',
    membershipStatus: status,
    subscription,
    availableSlots,
    serverSlotStatus: request.serverId
      ? getVenomServerSlot(request.guildId, request.serverId)?.status ?? null
      : null,
  };
}

export function applyVenomEntitlementMode(
  decision: VenomAccessDecision,
  mode: VenomEntitlementMode,
): VenomGateResult {
  const explicitPlatformRestriction = decision.subscription?.platformOverrideStatus != null && !decision.permitted;
  if (explicitPlatformRestriction) {
    return { ...decision, allowed: false, mode, wouldDeny: true };
  }
  if (mode === 'off') {
    return { ...decision, allowed: true, mode, wouldDeny: false, reason: 'mode_off' };
  }
  if (mode === 'observe') {
    return { ...decision, allowed: true, mode, wouldDeny: !decision.permitted };
  }
  return { ...decision, allowed: decision.permitted, mode, wouldDeny: !decision.permitted };
}

export function authorizeVenomAccess(
  request: VenomAccessRequest,
  mode: VenomEntitlementMode,
): VenomGateResult {
  return applyVenomEntitlementMode(evaluateVenomAccess(request), mode);
}
