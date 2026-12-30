byte[] state(HttpServletRequest request) throws Exception {
  ObjectInputStream in = new ObjectInputStream(new ByteArrayInputStream(Base64.getDecoder().decode(request.getParameter("state"))));
  return ((ViewState) in.readObject()).bytes();
}
