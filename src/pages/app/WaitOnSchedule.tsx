import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../../auth/authContext";
import { usePhoneLayout } from "../../lib/usePhoneLayout";
import { Badge, Button, Card, EmptyState, Input, PageHeader, SectionHeader } from "../../components/ui";
import { getPublishedWaitOnScheduleForWeek } from "../../lib/waitOnQueries";
import {
  formatWaitOnSlotDate,
  formatWeekRange,
  getCurrentWeekStartValue,
  normalizeWeekStartInput,
  waitOnSlots,
  type WaitOnAssignment,
  type WaitOnSchedule as WaitOnScheduleRow,
  type WaitOnSlotKey,
} from "../../lib/waitOns";

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "An unexpected error occurred.";
}

function getAssignmentName(assignment: WaitOnAssignment) {
  return assignment.brotherName ?? assignment.brotherEmail ?? "Brother";
}

function buildAssignmentsBySlot(assignments: WaitOnAssignment[]) {
  return waitOnSlots.reduce<Record<WaitOnSlotKey, WaitOnAssignment[]>>((lookup, slot) => {
    lookup[slot.key] = assignments.filter((assignment) => assignment.slot_key === slot.key);
    return lookup;
  }, {} as Record<WaitOnSlotKey, WaitOnAssignment[]>);
}

export default function WaitOnSchedule() {
  const [searchParams, setSearchParams] = useSearchParams();
  const weekStart = normalizeWeekStartInput(searchParams.get("week") ?? getCurrentWeekStartValue());

  return (
    <PublishedWaitOnWeek
      key={weekStart}
      weekStart={weekStart}
      onWeekChange={(value) => setSearchParams({ week: normalizeWeekStartInput(value) })}
    />
  );
}

function PublishedWaitOnWeek({ weekStart, onWeekChange }: {
  weekStart: string;
  onWeekChange: (value: string) => void;
}) {
  const isPhone = usePhoneLayout();
  const { session } = useAuth();
  const userId = session?.user.id;
  const [schedule, setSchedule] = useState<WaitOnScheduleRow | null>(null);
  const [assignments, setAssignments] = useState<WaitOnAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const assignmentsBySlot = useMemo(() => buildAssignmentsBySlot(assignments), [assignments]);
  const myAssignmentsBySlot = useMemo(() => buildAssignmentsBySlot(assignments.filter(assignment => assignment.brother_id === userId)), [assignments, userId]);
  const mySlots = waitOnSlots.filter(slot => myAssignmentsBySlot[slot.key].length > 0);
  const publishedSlots = waitOnSlots.filter(slot => assignmentsBySlot[slot.key].length > 0);

  useEffect(() => {
    let ignore = false;

    async function loadPublishedWaitOns() {
      try {
        const scheduleData = await getPublishedWaitOnScheduleForWeek(weekStart);
        if (!ignore) {
          setSchedule(scheduleData.schedule);
          setAssignments(scheduleData.assignments);
        }
      } catch (error) {
        if (!ignore) {
          setSchedule(null);
          setAssignments([]);
          setErrorMessage(`Could not load the published wait-on form: ${getErrorMessage(error)}`);
        }
      } finally {
        if (!ignore) {
          setLoading(false);
        }
      }
    }

    void loadPublishedWaitOns();

    return () => {
      ignore = true;
    };
  }, [weekStart]);

  return (
    <Card className="wait-on-form-page">
      <PageHeader
        eyebrow="Wait-ons"
        title={isPhone ? "Wait-ons" : "Published Wait-on Form"}
        subtitle={formatWeekRange(weekStart)}
        bordered
        actions={<Button to="/app" variant="outline-secondary">Dashboard</Button>}
      />

      <div className="wait-on-toolbar">
        <Input
          label="Week of"
          type="date"
          value={weekStart}
          onChange={(event) => onWeekChange(event.target.value)}
          disabled={loading}
        />
        <div className="wait-on-status-strip">
          <Badge variant={schedule ? "success" : "neutral"}>
            {schedule ? "Published" : "No published form"}
          </Badge>
          <span>{assignments.length} assignment{assignments.length === 1 ? "" : "s"}</span>
        </div>
      </div>

      {loading && <p className="announcements-state">Loading wait-on form...</p>}
      {errorMessage && <div className="alert alert-danger mt-3 mb-0">{errorMessage}</div>}

      {!loading && !schedule && (
        <EmptyState
          title="No published wait-on form"
          description="The steward has not published a wait-on form for this week."
        />
      )}

      {!loading && schedule && (
        isPhone ? <>
          <section className="phone-summary mt-4" aria-label="My assignments">
            <SectionHeader title="My assignments" description={formatWeekRange(weekStart)} />
            {mySlots.length > 0 ? <PublishedSlots weekStart={weekStart} slots={mySlots}
              assignmentsBySlot={myAssignmentsBySlot} /> : <p className="text-body-secondary mb-0">You have no wait-ons assigned this week.</p>}
          </section>
          <details className="phone-disclosure mt-4">
            <summary>Full published schedule</summary>
            <div className="mt-3">
              {publishedSlots.length > 0 ? <PublishedSlots weekStart={weekStart} slots={publishedSlots}
                assignmentsBySlot={assignmentsBySlot} /> : <p className="text-body-secondary">No assignments have been published.</p>}
            </div>
          </details>
        </> : <>
          <SectionHeader title="Weekly wait-ons" description="Published assignments by slot." />
          <PublishedSlots weekStart={weekStart} slots={waitOnSlots} assignmentsBySlot={assignmentsBySlot} />
        </>
      )}
    </Card>
  );
}

function PublishedSlots({ weekStart, slots, assignmentsBySlot }: {
  weekStart: string;
  slots: typeof waitOnSlots;
  assignmentsBySlot: Record<WaitOnSlotKey, WaitOnAssignment[]>;
}) {
  return <div className="wait-on-slot-grid wait-on-slot-grid--published">
    {slots.map(slot => {
      const slotAssignments = assignmentsBySlot[slot.key];
      return <article className="wait-on-slot-card" key={slot.key}>
        <div className="wait-on-slot-header">
          <div>
            <Badge variant="neutral">{slot.day}</Badge>
            <h3>{slot.service}</h3>
            <p>{formatWaitOnSlotDate(weekStart, slot)}</p>
          </div>
          <Badge variant={slotAssignments.length > 0 ? "info" : "neutral"}>{slotAssignments.length}</Badge>
        </div>
        {slotAssignments.length === 0 ? <p className="wait-on-empty">No brothers assigned.</p> :
          <div className="wait-on-assignment-list">
            {slotAssignments.map(assignment => <div className="wait-on-assignment-row wait-on-assignment-row--published" key={assignment.id}>
              <span className="wait-on-assignment-name">{getAssignmentName(assignment)}</span>
            </div>)}
          </div>}
      </article>;
    })}
  </div>;
}
