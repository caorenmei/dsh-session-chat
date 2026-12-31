window.__ModuleLoader__.load({
  id: '@dsh-groups/plugin',
  factory() {
    return {
      inject: [],
      apply(ctx) {
        ctx.effect(() => {
          console.info('@dsh-groups/plugin client applied')
          return () => console.info('@dsh-groups/plugin client disposed')
        })
      },
    }
  },
})
