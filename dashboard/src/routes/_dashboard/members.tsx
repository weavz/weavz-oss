import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState, useCallback, useRef } from 'react'
import { Copy, Plus, Trash2, Users, Mail, Clock, X, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { PageHeader } from '@/components/page-header'
import { EmptyState } from '@/components/empty-state'
import { api, type Member, type Invitation, ApiError } from '@/lib/api'
import { toast } from 'sonner'
import { copyToClipboard, formatDate, formatRelativeDate } from '@/lib/utils'
import { readDashboardRouteCache, writeDashboardRouteCache } from '@/lib/dashboard-route-cache'

export const Route = createFileRoute('/_dashboard/members')({
  component: MembersPage,
})

const MEMBERS_ROUTE_CACHE_KEY = 'members:index'

interface MembersRouteSnapshot {
  members: Member[]
  invitations: Invitation[]
  activeOrgRole: string | null
}

function getInitials(name: string | null, email: string | null): string {
  if (name) {
    const parts = name.trim().split(/\s+/)
    if (parts.length >= 2) {
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
    }
    return name.slice(0, 2).toUpperCase()
  }
  if (email) {
    return email.slice(0, 2).toUpperCase()
  }
  return '??'
}

function getRoleBadge(role: string) {
  switch (role) {
    case 'owner':
      return <Badge variant="default">Owner</Badge>
    case 'admin':
      return <Badge variant="secondary">Admin</Badge>
    case 'member':
      return <Badge variant="outline">Member</Badge>
    default:
      return <Badge variant="outline">{role}</Badge>
  }
}

function roleParts(role: string | null | undefined): string[] {
  return role ? role.split(',').map(part => part.trim()).filter(Boolean) : []
}

function canManageMembers(role: string | null | undefined) {
  return roleParts(role).some(part => part === 'owner' || part === 'admin')
}

function getInviteEmailFailureDetails(err: unknown): { invitation?: Invitation; acceptUrl?: string } | null {
  if (!(err instanceof ApiError) || err.code !== 'EMAIL_SEND_FAILED') return null
  if (!err.details || typeof err.details !== 'object') return null
  const details = err.details as { invitation?: Invitation; acceptUrl?: unknown }
  return typeof details.acceptUrl === 'string'
    ? { invitation: details.invitation, acceptUrl: details.acceptUrl }
    : null
}

async function showInviteEmailFailure(err: ApiError, fallback: string) {
  const details = getInviteEmailFailureDetails(err)
  if (!details?.acceptUrl) {
    toast.error(err.message || fallback)
    return
  }

  const copied = await copyToClipboard(details.acceptUrl)
  toast.warning('Invitation saved, but email was not delivered', {
    description: copied
      ? 'The invite link was copied to your clipboard. Check email delivery, then resend from Pending Invitations.'
      : details.acceptUrl,
  })
}

function MembersPage() {
  const cachedSnapshot = useRef(readDashboardRouteCache<MembersRouteSnapshot>(MEMBERS_ROUTE_CACHE_KEY)).current
  const [members, setMembers] = useState<Member[]>(() => cachedSnapshot?.members ?? [])
  const [invitations, setInvitations] = useState<Invitation[]>(() => cachedSnapshot?.invitations ?? [])
  const [activeOrgRole, setActiveOrgRole] = useState<string | null>(() => cachedSnapshot?.activeOrgRole ?? null)
  const [loading, setLoading] = useState(() => !cachedSnapshot)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [resendingInvitationId, setResendingInvitationId] = useState<string | null>(null)
  const canManage = canManageMembers(activeOrgRole)

  const load = useCallback(() => {
    if (!readDashboardRouteCache<MembersRouteSnapshot>(MEMBERS_ROUTE_CACHE_KEY)) {
      setLoading(true)
    }
    api.auth.me()
      .then(async me => {
        const role = me.activeOrg?.role ?? null
        const mayManage = canManageMembers(role)
        const [memberData, invitationData] = await Promise.all([
          api.members.list(),
          mayManage
            ? api.members.invitations()
              .catch(() => ({ invitations: [] }))
            : Promise.resolve({ invitations: [] }),
        ])
        const snapshot: MembersRouteSnapshot = {
          members: memberData.members,
          invitations: invitationData.invitations.filter(i => i.status === 'pending'),
          activeOrgRole: role,
        }
        writeDashboardRouteCache(MEMBERS_ROUTE_CACHE_KEY, snapshot)
        setMembers(snapshot.members)
        setInvitations(snapshot.invitations)
        setActiveOrgRole(snapshot.activeOrgRole)
      })
      .catch(() => toast.error('Failed to load members'))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  const handleRoleChange = async (memberId: string, role: string) => {
    try {
      await api.members.update(memberId, { role })
      const nextMembers = members.map(m => m.id === memberId ? { ...m, role } : m)
      setMembers(nextMembers)
      writeDashboardRouteCache(MEMBERS_ROUTE_CACHE_KEY, { members: nextMembers, invitations, activeOrgRole })
      toast.success('Role updated')
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to update role')
    }
  }

  const handleDelete = async () => {
    if (!deleteId) return
    try {
      await api.members.delete(deleteId)
      const nextMembers = members.filter(m => m.id !== deleteId)
      setMembers(nextMembers)
      writeDashboardRouteCache(MEMBERS_ROUTE_CACHE_KEY, { members: nextMembers, invitations, activeOrgRole })
      toast.success('Member removed')
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to remove member')
    }
    setDeleteId(null)
  }

  const handleRevokeInvitation = async (invitationId: string) => {
    try {
      await api.members.revokeInvitation(invitationId)
      const nextInvitations = invitations.filter(i => i.id !== invitationId)
      setInvitations(nextInvitations)
      writeDashboardRouteCache(MEMBERS_ROUTE_CACHE_KEY, { members, invitations: nextInvitations, activeOrgRole })
      toast.success('Invitation revoked')
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to revoke invitation')
    }
  }

  const handleCopyInvitationLink = async (invitationId: string) => {
    const acceptUrl = `${window.location.origin}/invite/${invitationId}`
    const copied = await copyToClipboard(acceptUrl)
    if (copied) {
      toast.success('Invite link copied')
    } else {
      toast.warning('Copy the invite link manually', { description: acceptUrl })
    }
  }

  const handleResendInvitation = async (invitation: Invitation) => {
    setResendingInvitationId(invitation.id)
    try {
      const res = await api.members.resendInvitation(invitation.id)
      const nextInvitations = invitations.map(item => item.id === invitation.id ? res.invitation : item)
      setInvitations(nextInvitations)
      writeDashboardRouteCache(MEMBERS_ROUTE_CACHE_KEY, { members, invitations: nextInvitations, activeOrgRole })
      toast.success(`Invite resent to ${invitation.email}`)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'EMAIL_SEND_FAILED') {
        await showInviteEmailFailure(err, 'Failed to resend invite')
      } else {
        toast.error(err instanceof ApiError ? err.message : 'Failed to resend invite')
      }
    } finally {
      setResendingInvitationId(null)
    }
  }

  const deleteMember = deleteId ? members.find(m => m.id === deleteId) : null

  return (
    <div>
      <PageHeader
        title="Members"
        description="Manage your project's team members"
        icon={Users}
      >
        {canManage && (
          <InviteMemberDialog open={inviteOpen} onOpenChange={setInviteOpen} onCreated={load} />
        )}
      </PageHeader>

      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 p-3">
              <Skeleton className="size-10 rounded-full" />
              <div className="space-y-2 flex-1">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-3 w-48" />
              </div>
              <Skeleton className="h-6 w-16" />
            </div>
          ))}
        </div>
      ) : members.length === 0 && invitations.length === 0 ? (
        <EmptyState
          icon={Users}
          title={canManage ? 'No members yet' : 'No members found'}
          description={canManage
            ? 'Invite users to your project to collaborate on integrations.'
            : 'Project members will appear here when an admin adds them.'}
          action={canManage ? { label: 'Invite Member', onClick: () => setInviteOpen(true) } : undefined}
        />
      ) : (
        <div className="space-y-6">
          {!canManage && (
            <div className="rounded-lg border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
              You can view project members, but only admins and owners can invite teammates or change access.
            </div>
          )}

          {/* Active Members */}
          <div className="border rounded-lg overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Member</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Joined</TableHead>
                  <TableHead className="w-10"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {members.map(member => (
                  <TableRow key={member.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <Avatar className="size-8">
                          {member.userImage && (
                            <AvatarImage src={member.userImage} alt={member.userName ?? ''} />
                          )}
                          <AvatarFallback className="text-xs">
                            {getInitials(member.userName, member.userEmail)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <div className="font-medium text-sm truncate">
                            {member.userName ?? 'Unknown User'}
                          </div>
                          <div className="text-xs text-muted-foreground truncate">
                            {member.userEmail ?? member.userId}
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      {!canManage ? (
                        getRoleBadge(member.role)
                      ) : member.role === 'owner' ? (
                        getRoleBadge('owner')
                      ) : (
                        <Select
                          value={member.role}
                          onValueChange={role => handleRoleChange(member.id, role)}
                        >
                          <SelectTrigger className="w-28 h-8">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="admin">Admin</SelectItem>
                            <SelectItem value="member">Member</SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {formatRelativeDate(member.createdAt)}
                    </TableCell>
                    <TableCell>
                      {canManage && member.role !== 'owner' && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-7 text-destructive hover:text-destructive"
                          onClick={() => setDeleteId(member.id)}
                          aria-label="Remove member"
                        >
                          <Trash2 className="size-3" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {/* Pending Invitations */}
          {invitations.length > 0 && (
            <div>
              <h3 className="text-sm font-medium text-muted-foreground mb-3 flex items-center gap-2">
                <Clock className="size-4" />
                Pending Invitations ({invitations.length})
              </h3>
              <div className="border rounded-lg overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Email</TableHead>
                      <TableHead>Role</TableHead>
                      <TableHead>Sent</TableHead>
                      <TableHead className="w-[116px]"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {invitations.map(invitation => (
                      <TableRow key={invitation.id} className="opacity-75">
                        <TableCell>
                          <div className="flex items-center gap-3">
                            <div className="size-8 rounded-full bg-muted flex items-center justify-center">
                              <Mail className="size-3.5 text-muted-foreground" />
                            </div>
                            <div className="min-w-0">
                              <div className="font-medium text-sm truncate">
                                {invitation.email}
                              </div>
                              <div className="text-xs text-amber-500">
                                Pending
                              </div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>{getRoleBadge(invitation.role)}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          <div>{formatRelativeDate(invitation.createdAt)}</div>
                          <div className="text-xs">Expires {formatDate(invitation.expiresAt)}</div>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-7 text-muted-foreground hover:text-foreground"
                              onClick={() => handleCopyInvitationLink(invitation.id)}
                              title="Copy invite link"
                              aria-label={`Copy invite link for ${invitation.email}`}
                            >
                              <Copy className="size-3" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-7 text-muted-foreground hover:text-foreground"
                              onClick={() => handleResendInvitation(invitation)}
                              disabled={resendingInvitationId === invitation.id}
                              title="Resend invite"
                              aria-label={`Resend invite to ${invitation.email}`}
                            >
                              <RefreshCw className={`size-3 ${resendingInvitationId === invitation.id ? 'animate-spin' : ''}`} />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-7 text-muted-foreground hover:text-destructive"
                              onClick={() => handleRevokeInvitation(invitation.id)}
                              title="Revoke invitation"
                              aria-label="Revoke invitation"
                            >
                              <X className="size-3" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </div>
      )}

      <Dialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove Member</DialogTitle>
            <DialogDescription>
              {deleteMember?.userName
                ? `${deleteMember.userName} will lose access to the project.`
                : 'This member will lose access to the project.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteId(null)}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete}>Remove</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// -- Invite Member Dialog ---------------------------------------------------

function InviteMemberDialog({
  open, onOpenChange, onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: () => void
}) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('member')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (open) { setEmail(''); setRole('member') }
  }, [open])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      await api.members.invite({
        email,
        role,
      })
      toast.success(`Invitation sent to ${email}`)
      onOpenChange(false)
      onCreated()
    } catch (err) {
      if (err instanceof ApiError && err.code === 'EMAIL_SEND_FAILED') {
        await showInviteEmailFailure(err, 'Failed to send invitation')
        onOpenChange(false)
        onCreated()
      } else {
        toast.error(err instanceof ApiError ? err.message : err instanceof Error ? err.message : 'Failed to send invitation')
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button><Plus className="mr-2 size-4" /> Invite Member</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite Member</DialogTitle>
          <DialogDescription>Send an email invitation to join your project.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="member-email">Email Address</Label>
            <Input
              id="member-email"
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="colleague@company.com"
              required
            />
          </div>
          <div className="space-y-2">
            <Label>Role</Label>
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="admin">Admin</SelectItem>
                <SelectItem value="member">Member</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={loading}>
              {loading ? 'Sending...' : 'Send Invitation'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
