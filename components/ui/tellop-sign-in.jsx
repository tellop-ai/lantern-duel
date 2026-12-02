import { Button } from "@/components/ui/button"
import { getLocale, t } from "@/lib/i18n"
import { SIGN_IN, SIGN_OUT } from "@/lib/door"

/**
 * Tellop's sign-in for a visitor of this app online (`AGENTS.md` rule 1), and its sign-out.
 *
 * Each is one button in a form sent (POST) to Tellop's own path at this app's door. Tellop's
 * sign-in page, on Tellop's own address, does the rest: this app never sees a password, and
 * never draws an online visitor a sign-in form, a password field or an account screen of its own.
 *
 * Draw `SignInWithTellop` while `currentPerson().signedIn` is `false`, and beside the words
 * of an AI failure whose `wordsKey` is `ai.signInToUse`. Draw `SignOutOfTellop` while it is
 * `true`. Draw neither while it is `null`. Each takes the button's look (`variant`, `size`,
 * `className`) and nothing else: where it is sent and what it says are Tellop's.
 */
function SignInWithTellop({ locale = getLocale(), variant, size, className }) {
  return (
    <form data-slot="tellop-sign-in" method="post" action={SIGN_IN} className="contents">
      <Button type="submit" variant={variant} size={size} className={className}>{t("person.signIn", locale)}</Button>
    </form>
  )
}

function SignOutOfTellop({ locale = getLocale(), variant = "outline", size, className }) {
  return (
    <form data-slot="tellop-sign-out" method="post" action={SIGN_OUT} className="contents">
      <Button type="submit" variant={variant} size={size} className={className}>{t("person.signOut", locale)}</Button>
    </form>
  )
}

export { SignInWithTellop, SignOutOfTellop }
