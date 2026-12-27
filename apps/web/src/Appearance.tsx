import { Button, Dropdown, DropdownItem, DropdownMenu, DropdownTrigger } from '@heroui/react'
import { Moon, Sun, SunMoon } from 'lucide-react'
import { useSyncExternalStore } from 'react'

const appearances = {
  light: { label: '浅色', icon: Sun },
  dark: { label: '深色', icon: Moon },
  system: { label: '跟随系统', icon: SunMoon },
}

function subscribe(notify: () => void) {
  document.addEventListener('travel:appearance-changed', notify)
  return () => document.removeEventListener('travel:appearance-changed', notify)
}
function getMode() {
  const mode = document.documentElement.dataset.appearance
  return mode === 'light' || mode === 'dark' ? mode : 'system'
}

export function Appearance() {
  const mode = useSyncExternalStore(subscribe, getMode, () => 'system' as const)
  const { icon: Icon, label } = appearances[mode]
  return (
    <Dropdown placement="bottom-end" classNames={{ content: 'appearance-menu' }}>
      <DropdownTrigger>
        <Button
          isIconOnly
          radius="full"
          variant="light"
          color="primary"
          className="appearance-button"
          aria-label={`切换外观，当前${label}`}
          title={`外观 · ${label}`}
        >
          <Icon size={19} aria-hidden />
        </Button>
      </DropdownTrigger>
      <DropdownMenu
        aria-label="外观"
        selectionMode="single"
        disallowEmptySelection
        selectedKeys={[mode]}
        onAction={(key) => document.dispatchEvent(new CustomEvent('travel:set-appearance', { detail: key }))}
      >
        {Object.entries(appearances).map(([key, { icon: ItemIcon, label }]) => (
          <DropdownItem key={key} startContent={<ItemIcon size={17} aria-hidden />} textValue={label}>
            {label}
          </DropdownItem>
        ))}
      </DropdownMenu>
    </Dropdown>
  )
}
