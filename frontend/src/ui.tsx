import { Button as HeroButton } from '@heroui/react'
import type { ReactNode } from 'react'
type ActionProps = {
  children: ReactNode
  type?: 'button' | 'submit'
  onPress?: () => void
  isDisabled?: boolean
  className?: string
  'aria-pressed'?: boolean
  'aria-label'?: string
}
export function Button(props: ActionProps) {
  return <HeroButton {...props} />
}
