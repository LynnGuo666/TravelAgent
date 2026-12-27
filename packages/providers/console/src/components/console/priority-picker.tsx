import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

export type PriorityOption = { value: string; label: string };

export function PriorityPicker({
  label,
  options,
  value,
  onChange,
  description,
}: {
  label: string;
  options: PriorityOption[];
  value: string[];
  onChange: (value: string[]) => void;
  description?: string;
}) {
  const labels = new Map(options.map(option => [option.value, option.label]));

  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <ToggleGroup
        type="multiple"
        variant="outline"
        size="sm"
        value={value}
        onValueChange={onChange}
        className="flex w-full flex-wrap justify-start"
      >
        {options.map(option => {
          const rank = value.indexOf(option.value);
          return (
            <ToggleGroupItem key={option.value} value={option.value} className="gap-1.5">
              {rank >= 0 ? (
                <span className="flex size-4 items-center justify-center rounded-full bg-background text-[10px] font-semibold text-foreground">
                  {rank + 1}
                </span>
              ) : null}
              {option.label}
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>
      <FieldDescription>{description ?? '点击顺序即优先级，再点一次取消。'}</FieldDescription>
      {value.length ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>当前：{value.map((item, index) => `${index + 1}. ${labels.get(item) ?? item}`).join(' → ')}</span>
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange([])}>
            清空
          </Button>
        </div>
      ) : null}
    </Field>
  );
}
