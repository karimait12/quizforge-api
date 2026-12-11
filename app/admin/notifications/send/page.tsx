import { createCampaign, createAndSendCampaign } from '../actions';
import TestNotificationForm from './test-form';

export const dynamic = 'force-dynamic';

export default function SendNotificationPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Send notification</h1>
        <p className="mt-1 text-sm text-muted-foreground">Compose and schedule a notification campaign with live preview.</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <form action={createCampaign} className="card p-5 space-y-4">
          <div>
            <label className="mb-2 block text-sm font-medium">Title</label>
            <input name="title" className="input" required />
          </div>
          <div>
            <label className="mb-2 block text-sm font-medium">Message</label>
            <textarea name="body" className="input min-h-28" required />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-2 block text-sm font-medium">Type</label>
              <select name="notificationType" className="input">
                <option value="push">Push</option>
                <option value="in_app">In-app</option>
                <option value="email">Email</option>
              </select>
            </div>
            <div>
              <label className="mb-2 block text-sm font-medium">Priority</label>
              <select name="priority" className="input">
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-2 block text-sm font-medium">Language</label>
              <select name="language" className="input">
                <option value="en">English</option>
                <option value="fr">French</option>
                <option value="ar">Arabic</option>
              </select>
            </div>
            <div>
              <label className="mb-2 block text-sm font-medium">Category</label>
              <select name="category" className="input">
                <option value="general">General</option>
                <option value="learning">Learning</option>
                <option value="promotions">Promotions</option>
                <option value="achievements">Achievements</option>
                <option value="security">Security</option>
                <option value="system">System</option>
              </select>
            </div>
          </div>
          <div>
            <label className="mb-2 block text-sm font-medium">Audience</label>
            <select name="audienceType" className="input">
              <option value="all">All registered users</option>
              <option value="users">Specific users</option>
              <option value="new_users">New users (7 days)</option>
              <option value="active_users">Active users (7 days)</option>
              <option value="inactive_users">Inactive users</option>
              <option value="inactive_days">Inactive (custom days)</option>
              <option value="no_quiz">No quiz generated</option>
              <option value="unverified">Unverified email</option>
              <option value="xp_level">XP level range</option>
              <option value="level_range">Level range</option>
              <option value="subscription">Subscription plan</option>
              <option value="premium">Premium users</option>
              <option value="free">Free users</option>
              <option value="language">By language</option>
              <option value="inactive_streak">Inactive streak</option>
            </select>
          </div>
          <div>
            <label className="mb-2 block text-sm font-medium">User IDs (comma-separated)</label>
            <input name="userIds" className="input" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-2 block text-sm font-medium">Min level</label>
              <input name="minLevel" type="number" className="input" />
            </div>
            <div>
              <label className="mb-2 block text-sm font-medium">Max level</label>
              <input name="maxLevel" type="number" className="input" />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-2 block text-sm font-medium">Plan</label>
              <select name="plan" className="input">
                <option value="free">Free</option>
                <option value="premium">Premium</option>
              </select>
            </div>
            <div>
              <label className="mb-2 block text-sm font-medium">Inactive days</label>
              <input name="inactiveDays" type="number" defaultValue={14} className="input" />
            </div>
          </div>
          <div>
            <label className="mb-2 block text-sm font-medium">Deep link</label>
            <input name="deepLink" className="input" placeholder="/(tabs)/home" />
          </div>
          <div>
            <label className="mb-2 block text-sm font-medium">Icon URL</label>
            <input name="iconUrl" className="input" />
          </div>
          <div>
            <label className="mb-2 block text-sm font-medium">Image URL</label>
            <input name="imageUrl" className="input" />
          </div>
          <div>
            <label className="mb-2 block text-sm font-medium">Action buttons (JSON)</label>
            <input name="actionButtons" className="input" placeholder='[{"label":"Open","url":"/home"}]' />
          </div>
          <div>
            <label className="mb-2 block text-sm font-medium">Schedule (local)</label>
            <input name="scheduledAt" type="datetime-local" className="input" />
          </div>
          <div>
            <label className="mb-2 block text-sm font-medium">Expiration</label>
            <input name="expiresAt" type="datetime-local" className="input" />
          </div>
          <div>
            <label className="mb-2 block text-sm font-medium">Recurrence</label>
            <select name="recurrence" className="input">
              <option value="">None</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select>
          </div>
          <div>
            <label className="mb-2 block text-sm font-medium">Idempotency key (optional)</label>
            <input name="idempotencyKey" className="input" />
          </div>
          <div className="flex gap-3">
            <button type="submit" className="btn btn-primary flex-1">Save campaign</button>
            <button type="submit" formAction={createAndSendCampaign} className="btn flex-1">Send now</button>
          </div>
        </form>

        <div className="space-y-4">
          <div className="card p-5">
            <p className="font-medium">Mobile preview</p>
            <div className="mt-3 rounded-xl border border-border bg-card p-4 shadow-sm">
              <p className="text-xs font-semibold text-muted-foreground">QuizForge</p>
              <p className="mt-1 font-medium">Notification title</p>
              <p className="mt-1 text-muted-foreground">Message preview will appear here on the device.</p>
            </div>
          </div>

          <div className="card p-5">
            <h2 className="text-base font-semibold">Send test notification</h2>
            <TestNotificationForm />
          </div>
        </div>
      </div>
    </div>
  );
}