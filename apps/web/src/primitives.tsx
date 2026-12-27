import type { ReactNode } from 'react'
import { Button, Modal, ModalBody, ModalContent, ModalHeader, Spinner as HeroSpinner } from '@heroui/react'
import { AlertCircle, ArrowRight, X } from 'lucide-react'
import { Appearance } from './Appearance'

export function Brand({ compact }: { compact?: boolean }) {
  return (
    <a href="/" aria-label="旅笺首页" className={compact ? 'brand compact' : 'brand'}>
      <img src="/mark.svg" width="40" height="40" alt="" />
      <span>旅笺</span>
      {!compact && <small lang="en">Travel Agent</small>}
    </a>
  )
}

type DialogProps = {
  title: string
  children: ReactNode
  onClose: () => void
  pending?: boolean
  drawer?: boolean
}

export function Dialog({ title, children, onClose, pending, drawer }: DialogProps) {
  return (
    <Modal
      isOpen
      hideCloseButton
      placement="center"
      scrollBehavior="inside"
      isDismissable={!pending}
      isKeyboardDismissDisabled={pending}
      onClose={() => !pending && onClose()}
      classNames={{
        base: drawer ? 'modal drawer' : 'modal',
        backdrop: 'dialog-shade',
        body: 'dialog-body',
      }}
    >
      <ModalContent>
        <div className="dialog-top">
          <ModalHeader as="h2">{title}</ModalHeader>
          <Button
            isIconOnly
            radius="full"
            variant="light"
            onPress={onClose}
            isDisabled={pending}
            aria-label="关闭"
          >
            <X size={19} />
          </Button>
        </div>
        <ModalBody>{children}</ModalBody>
      </ModalContent>
    </Modal>
  )
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="notice">
      <AlertCircle aria-hidden="true" size={17} />
      <div>{children}</div>
    </div>
  )
}

export function Spinner() {
  return <HeroSpinner aria-label="处理中" size="sm" color="current" />
}

export function Unavailable({ reason, retry }: { reason: string; retry?: () => void }) {
  return (
    <section className="center-state">
      <Appearance />
      <Brand />
      <h1>暂时无法打开行程</h1>
      <p role="alert">{reason}</p>
      <div className="dialog-actions">
        {retry && (
          <Button variant="bordered" color="primary" onPress={retry}>
            重试
          </Button>
        )}
        <a className="button primary" href="/">
          返回首页 <ArrowRight size={16} />
        </a>
      </div>
    </section>
  )
}
