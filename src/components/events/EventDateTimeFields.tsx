import Input from "../ui/Input";
import { eventDateTimeToInstant } from "../../lib/eventDateTime";

type EventDateTimeFieldsProps = {
  start: string;
  end: string;
  onStartChange: (value: string) => void;
  onEndChange: (value: string) => void;
  disabled?: boolean;
  startLabel?: string;
  endLabel?: string;
};

export default function EventDateTimeFields({
  start, end, onStartChange, onEndChange, disabled = false,
  startLabel = "Start", endLabel = "End",
}: EventDateTimeFieldsProps) {
  const invalidTimeMessage = "Choose a valid time in America/New_York.";
  return <>
    <Input label={startLabel} type="datetime-local" value={start} required disabled={disabled}
      error={start && !eventDateTimeToInstant(start) ? invalidTimeMessage : undefined}
      onChange={event => onStartChange(event.target.value)} />
    <Input label={endLabel} type="datetime-local" value={end} required disabled={disabled}
      error={end && !eventDateTimeToInstant(end) ? invalidTimeMessage : undefined}
      onChange={event => onEndChange(event.target.value)} />
    <p className="ui-field__hint budget-form-full">All event times use America/New_York (Eastern Time).</p>
  </>;
}
