import { apply } from '@/client/apply'
import { PACKAGE_NAME } from '@/shared/constants'

export const name = PACKAGE_NAME
export const inject = ['slots', 'locale']
export { apply }
