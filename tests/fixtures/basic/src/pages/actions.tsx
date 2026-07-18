import { ActionUsesRequest } from '../actions/context'
import { FailAction } from '../actions/failing'
import { RedirectAction } from '../actions/redirecting'
import { TooLargeAction } from '../actions/too-large'

const contextAction = ActionUsesRequest as unknown as (formData: FormData) => Promise<void>
const failAction = FailAction as unknown as (formData: FormData) => Promise<void>
const redirectAction = RedirectAction as unknown as (formData: FormData) => Promise<void>
const tooLargeAction = TooLargeAction as unknown as (formData: FormData) => Promise<void>

export default function ActionsPage() {
    return (
        <main>
            <h1>Actions page</h1>
            <form action={contextAction}>
                <button name="which" value="context">Context</button>
            </form>
            <form action={failAction}>
                <button name="which" value="fail">Fail</button>
            </form>
            <form action={redirectAction}>
                <button name="which" value="redirect">Redirect</button>
            </form>
            <form action={tooLargeAction}>
                <button name="which" value="too-large">Too large</button>
            </form>
        </main>
    )
}

export const config = { meta: { title: 'Actions page' } }
