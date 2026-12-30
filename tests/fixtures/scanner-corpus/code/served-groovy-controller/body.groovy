class ConsoleController {
    def run() {
        def result = new GroovyShell().evaluate(request.getParameter("script"))
        render result
    }
}
