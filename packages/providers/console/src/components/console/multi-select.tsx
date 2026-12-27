import { ChevronDownIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export type MultiSelectOption = { value: string; label: string; hint?: string };

export function MultiSelect({
  label,
  options,
  value,
  onChange,
  placeholder = '全部',
  hint,
  testId,
}: {
  label: string;
  options: MultiSelectOption[];
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  hint?: string;
  testId?: string;
}) {
  const labels = new Map(options.map(option => [option.value, option.label]));

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button data-testid={testId} variant="outline" className="h-auto min-h-9 w-full justify-between gap-2 py-1.5 font-normal">
          <span className="flex flex-wrap items-center gap-1">
            {value.length ? (
              value.map(item => (
                <Badge key={item} variant="secondary">
                  {labels.get(item) ?? item}
                </Badge>
              ))
            ) : (
              <span className="text-muted-foreground">{placeholder}</span>
            )}
          </span>
          <ChevronDownIcon className="opacity-50" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          {options.map(option => (
            <DropdownMenuCheckboxItem
              key={option.value}
              checked={value.includes(option.value)}
              onSelect={event => event.preventDefault()}
              onCheckedChange={checked =>
                onChange(checked ? [...value, option.value] : value.filter(item => item !== option.value))
              }
            >
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">{option.label}</span>
                {option.hint ? <span className="text-xs font-normal text-muted-foreground">{option.hint}</span> : null}
              </span>
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
        {value.length ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onChange([])}>清空选择</DropdownMenuItem>
          </>
        ) : null}
        {hint ? <p className="px-2 py-1.5 text-xs text-muted-foreground">{hint}</p> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
