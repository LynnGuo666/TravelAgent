import { useState } from 'react';
import { BracesIcon, CopyIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';

function textOf(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2) ?? 'null';
  } catch {
    return String(value);
  }
}

export function JsonDialog({
  title,
  value,
  label = 'JSON',
  description,
}: {
  title: string;
  value: unknown;
  label?: string;
  description?: string;
}) {
  const [copied, setCopied] = useState(false);
  const text = textOf(value);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // 剪贴板不可用时保持原样，用户仍可手动选择文本
    }
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <BracesIcon data-icon="inline-start" />
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description ?? `共 ${text.length} 字符`}</DialogDescription>
        </DialogHeader>
        <ScrollArea className="max-h-[60vh] rounded-md border bg-muted/40">
          <pre className="p-4 text-xs leading-relaxed whitespace-pre-wrap break-all">{text}</pre>
        </ScrollArea>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={copy}>
            <CopyIcon data-icon="inline-start" />
            {copied ? '已复制' : '复制'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
