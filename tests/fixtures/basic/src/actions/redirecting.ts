'use server'

import { redirect } from 'hedhop/server'

export async function RedirectAction(): Promise<Response> {
    return redirect('/unicode/redirected')
}
