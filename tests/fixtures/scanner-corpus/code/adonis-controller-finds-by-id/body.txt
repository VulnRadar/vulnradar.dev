import Post from "#models/post";

export default class PostsController {
  async show({ params, view }) {
    const post = await Post.find(params.id);
    return view.render("posts/show", { post });
  }

  async edit({ request, view }) {
    const post = await Post.find(request.param("id"));
    return view.render("posts/edit", { post });
  }
}
