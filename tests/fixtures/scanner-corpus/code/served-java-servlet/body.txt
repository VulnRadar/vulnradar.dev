package test.example;

import java.io.*;
import java.util.Base64;
import javax.servlet.http.*;

public class CartServlet extends HttpServlet {
  protected void doPost(HttpServletRequest request, HttpServletResponse response) throws IOException {
    try (ObjectInputStream in = new ObjectInputStream(request.getInputStream())) {
      Cart cart = (Cart) in.readObject();
      response.getWriter().print(cart.total());
    } catch (ClassNotFoundException e) {
      response.sendError(400);
    }
  }

  protected void doGet(HttpServletRequest request, HttpServletResponse response) throws IOException {
    Runtime.getRuntime().exec(new String[] {"/bin/sh", "-c", "ping -c 1 " + request.getParameter("host")});
  }
}
