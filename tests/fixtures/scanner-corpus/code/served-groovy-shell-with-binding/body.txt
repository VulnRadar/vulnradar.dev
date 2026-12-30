class RuleController {
    def test() {
        def binding = new Binding(user: session.user)
        render new GroovyShell(binding).evaluate(params.rule)
    }
}
