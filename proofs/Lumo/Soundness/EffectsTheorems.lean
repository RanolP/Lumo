import Lumo.Soundness.EffectsRuntime

namespace Lumo.Soundness.Effects

def CTy.kind : CTy → Nat
  | .ret _ => 0
  | .fn _ _ _ => 1
  | .handler _ _ => 2

def Comp.kind : Comp → Nat
  | .ret _ => 0
  | .fn _ _ _ => 1
  | .handler _ _ => 2
  | _ => 3

theorem sub_kind (h : SubC r t) : r.kind = t.kind := by cases h <;> rfl

theorem terminal_kind (h : CompTy sig s A Γ es c t) :
    Terminal c → c.kind = t.kind := by
  refine CompTy.rec
    (motive_1 := fun _ _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ c t _ => Terminal c → c.kind = t.kind)
    (motive_4 := fun _ _ _ _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals intros
  all_goals try trivial
  all_goals try rfl
  all_goals try assumption
  case refine_19 =>
    rename_i h hs wf ih ht
    exact (ih ht).trans (sub_kind hs)
  case refine_20 =>
    rename_i h hs ih ht
    exact ih ht
  all_goals rename_i ht
  all_goals cases ht

theorem vals_length (h : ValsTy sig s A Γ vs ts) : vs.length = ts.length := by
  refine ValsTy.rec
    (motive_1 := fun _ _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ vs ts _ => vs.length = ts.length)
    (motive_3 := fun _ _ _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals intros
  all_goals first | trivial | simp_all

theorem cap_closed (h : ValTy sig s A [] v (.cap ref)) :
    ∃ l a cap, v = .cap l a cap ∧ ref = .local l a cap ∧
      Resource.capability ref ∈ s := by
  cases h with
  | var hv _ => simp at hv
  | cap hm => exact ⟨_, _, _, rfl, rfl, hm⟩

theorem thunk_closed (h : ValTy sig s A [] v (.thunk captures r)) :
    ∃ c, v = .thunk c := by
  cases h with
  | var hv _ => simp at hv
  | thunk _ _ _ => exact ⟨_, rfl⟩

inductive Pending (sig : Signature) (s : Scope) : Comp → Prop where
  | perform : Active e → Resource.capability (.local l a cap) ∈ s →
      OperationAt sig cap op o → vs.length = o.params.length →
      Pending sig s (e.plug (.perform (.cap l a cap) op vs))
  | abort : Active e → Resource.abort l ∈ s →
      Pending sig s (e.plug (.abortAt l v))

def Context.comp : Context → Context → Context
  | .hole, f => f
  | .letE e b, f => .letE (e.comp f) b
  | .app e vs, f => .app (e.comp f) vs
  | .frame l cs e, f => .frame l cs (e.comp f)
  | .binding done ns e rest b, f => .binding done ns (e.comp f) rest b

theorem Context.comp_plug (e f : Context) (c : Comp) :
    (e.comp f).plug c = e.plug (f.plug c) := by
  induction e <;> simp_all [Context.comp, Context.plug]

theorem Active.comp (h : Active e) (hf : Active f) : Active (e.comp f) := by
  induction h <;> simp_all [Context.comp] <;> constructor <;> assumption

theorem Pending.context (h : Pending sig s c) (he : Active e) :
    Pending sig s (e.plug c) := by
  cases h with
  | perform hf hm ho hl =>
    rw [← Context.comp_plug]
    exact .perform (he.comp hf) hm ho hl
  | abort hf hm =>
    rw [← Context.comp_plug]
    exact .abort (he.comp hf) hm

def CTy.arity : CTy → Nat
  | .fn _ ts _ => ts.length
  | _ => 0

theorem fn_arity (h : CompTy sig s A Γ es c r) :
    ∀ fs ts b, c = .fn fs ts b → ts.length = r.arity := by
  refine CompTy.rec
    (motive_1 := fun _ _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ c r _ => ∀ fs ts b, c = .fn fs ts b → ts.length = r.arity)
    (motive_4 := fun _ _ _ _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals intros
  all_goals try trivial
  all_goals try contradiction
  case refine_12 =>
    rename_i heq
    cases heq
    rfl
  case refine_19 =>
    rename_i h hs wf ih fs ts b heq
    have hi := ih fs ts b heq
    cases hs <;> exact hi
  case refine_20 =>
    rename_i h hs ih fs ts b heq
    exact ih fs ts b heq

theorem fresh_exists (xs : List Nat) : ∃ l, l ∉ xs := by
  have bound : ∀ k ∈ xs, k ≤ xs.foldr Nat.max 0 := by
    induction xs with
    | nil => simp
    | cons x xs ih =>
      intro k hk
      rcases List.mem_cons.mp hk with rfl | hk
      · exact Nat.le_max_left _ _
      · exact Nat.le_trans (ih k hk) (Nat.le_max_right _ _)
  exact ⟨xs.foldr Nat.max 0 + 1, fun h => by have := bound _ h; omega⟩

def Advances (sig : Signature) (s : Scope) (c : Comp) : Prop :=
  Terminal c ∨ (∀ allocated, ∃ c', Step allocated c c') ∨ Pending sig s c

def BindingsAdvance (sig : Signature) (s : Scope) (bs : List Binding) : Prop :=
  (∀ l, ∃ cs, Ready l bs cs) ∨
  ∃ done ns h rest, bs = done ++ (.mk ns h :: rest) ∧ HandlersDone done ∧
    ((∀ allocated, ∃ h', Step allocated h h') ∨ Pending sig s h)

theorem Pending.weaken (h : Pending sig s c) (hs : Included s t) : Pending sig t c := by
  cases h with
  | perform he hm ho hl => exact .perform he (hs _ hm) ho hl
  | abort he hm => exact .abort he (hs _ hm)

theorem ready_done (h : Ready l bs cs) : HandlersDone bs := by
  induction h with
  | nil => simp [HandlersDone]
  | cons h ih =>
    intro b hb
    rcases List.mem_cons.mp hb with rfl | hb
    · exact ⟨_, _, _, rfl⟩
    · exact ih b hb

theorem advances_context (ha : Active e)
    (h : (∀ allocated, ∃ c', Step allocated c c') ∨ Pending sig s c) :
    (∀ allocated, ∃ c', Step allocated (e.plug c) c') ∨ Pending sig s (e.plug c) := by
  rcases h with hs | hp
  · left
    intro allocated
    obtain ⟨c', hc'⟩ := hs ((e.plug c).labels ++ allocated)
    exact ⟨e.plug c', .context ha hc'⟩
  · exact Or.inr (hp.context ha)

theorem capScope_mem (h : Resource.capability (.local k a cap) ∈ capScope l ns) :
    k = l ∧ (a, cap) ∈ ns := by
  simp only [capScope, capRefs, List.mem_map] at h
  obtain ⟨ref, ⟨⟨a', cap'⟩, hm, he⟩, he'⟩ := h
  cases he
  cases he'
  exact ⟨rfl, hm⟩

theorem frame_pending (hc : FrameClausesTy sig (capScope l ns ++ s) A [] es l r cs ns)
    (hp : Pending sig (Resource.abort l :: (capScope l ns ++ s)) b) :
    (∀ allocated, ∃ c', Step allocated (.frame l cs b) c') ∨
      Pending sig s (.frame l cs b) := by
  cases hp with
  | @perform e k a cap op o vs he hm ho hl =>
    simp only [List.mem_cons, Resource.capability.injEq, reduceCtorEq, false_or,
      List.mem_append] at hm
    rcases hm with hm | hm
    · obtain ⟨rfl, hns⟩ := capScope_mem hm
      cases hc with
      | intro complete _ _ =>
        obtain ⟨body, hb⟩ := complete a cap hns op o ho
        exact Or.inl fun _ => ⟨_, Step.perform he hb hl⟩
    · exact Or.inr (.perform (.frame he) hm ho hl)
  | @abort e k v he hm =>
    simp only [List.mem_cons, Resource.abort.injEq, List.mem_append] at hm
    rcases hm with rfl | hm | hm
    · exact Or.inl fun _ => ⟨_, Step.abort he⟩
    · simp [capScope, List.mem_map] at hm
    · exact Or.inr (.abort (.frame he) hm)

theorem bindings_runtimeOK_head
    (h : Bindings.RuntimeOK (.mk ns c :: bs)) : RuntimeOK c := by
  cases c <;> exact h.1

theorem handlersDone_cons (h : HandlersDone bs) :
    HandlersDone (.mk ns (.handler r cs) :: bs) := by
  intro b hb
  rcases List.mem_cons.mp hb with rfl | hb
  · exact ⟨_, _, _, rfl⟩
  · exact h b hb

theorem progress_general (h : CompTy sig s A Γ es c r) :
    Γ = [] → RuntimeOK c → Advances sig s c := by
  refine CompTy.rec
    (motive_1 := fun _ _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ _ _ _ => True)
    (motive_3 := fun s _ Γ _ c _ _ => Γ = [] → RuntimeOK c → Advances sig s c)
    (motive_4 := fun _ _ _ _ _ _ _ _ => True)
    (motive_5 := fun s _ Γ _ _ bs _ => Γ = [] → Bindings.RuntimeOK bs → BindingsAdvance sig s bs)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals try (intros; trivial)
  case refine_8 =>
    intro c t s A Γ es hc hΓ hok
    rcases Core.progress (p := []) (by constructor <;> simp) hc with ht | ⟨c', hs⟩
    · have hk := Core.typed_terminalKind hc
      cases ht with
      | ret => exact .inr (.inl fun _ => ⟨_, Step.pureReturn⟩)
      | fn => contradiction
      | bundle => simp [Core.TerminalKind, Core.CTy.kind] at hk
    · exact .inr (.inl fun _ => ⟨_, Step.pure hs⟩)
  case refine_9 => intros; exact .inl .ret
  case refine_10 =>
    intro s A Γ es c t b r hc hb ihc ihb hΓ hok
    rcases ihc hΓ hok.1 with ht | hs
    · have hk := terminal_kind hc ht
      cases ht with
      | ret => exact .inr (.inl fun _ => ⟨_, Step.letReturn⟩)
      | fn => simp [Comp.kind, CTy.kind] at hk
      | handler => simp [Comp.kind, CTy.kind] at hk
    · exact .inr (advances_context (e := .letE .hole b) (.letE .hole) hs)
  case refine_11 =>
    intro s A Γ v captures r es hv he ih hΓ hok
    subst Γ
    obtain ⟨body, rfl⟩ := thunk_closed hv
    exact .inr (.inl fun _ => ⟨_, Step.forceThunk⟩)
  case refine_12 => intros; exact .inl .fn
  case refine_13 =>
    intro s A Γ es f fs ts r vs hf he hv ihf ihv hΓ hok
    rcases ihf hΓ hok.1 with ht | hs
    · have hk := terminal_kind hf ht
      cases ht with
      | ret => simp [Comp.kind, CTy.kind] at hk
      | fn =>
        rename_i ffs fts b
        have ha := fn_arity hf ffs fts b rfl
        exact .inr (.inl fun _ => ⟨_, Step.beta ((vals_length hv).trans ha.symm)⟩)
      | handler => simp [Comp.kind, CTy.kind] at hk
    · exact .inr (advances_context (e := .app .hole vs) (.app .hole) hs)
  case refine_14 => intros; exact .inl .handler
  case refine_15 =>
    intro s r bs A Γ es b hw hn hh hb ihh ihb hΓ hok
    rcases ihh hΓ hok.1 with hr | ⟨done, ns, hc, rest, heq, hd, ha⟩
    · right; left
      intro allocated
      obtain ⟨l, hl⟩ := fresh_exists (allocated ++ (Comp.withE bs b).labels)
      have hla : l ∉ allocated := fun hm => hl (List.mem_append_left _ hm)
      have hlf : Fresh l (.withE bs b) := fun hm => hl (List.mem_append_right _ hm)
      obtain ⟨cs, hcs⟩ := hr l
      exact ⟨_, .destructure hla hlf hcs⟩
    · subst bs
      exact .inr (advances_context
        (e := .binding done ns .hole rest b) (.binding hd .hole) ha)
  case refine_16 =>
    intro l r A s Γ v es t ha hm hv hw ih hΓ hok
    exact .inr (.inr (.abort .hole hm))
  case refine_17 =>
    intro s A Γ c ref es op o vs hv he ho hvs hw ihv ihvs hΓ hok
    subst Γ
    obtain ⟨l, a, cap, rfl, rfl, hm⟩ := cap_closed hv
    exact .inr (.inr (.perform .hole hm ho (vals_length hvs)))
  case refine_18 =>
    intro s l r ns A Γ es cs b hf hw hn hc hb ihc ihb hΓ hok
    rcases ihb hΓ hok.2 with ht | hs | hp
    · have hk := terminal_kind hb ht
      cases ht with
      | ret => exact .inr (.inl fun _ => ⟨_, Step.withReturn⟩)
      | fn => simp [Comp.kind, CTy.kind] at hk
      | handler => simp [Comp.kind, CTy.kind] at hk
    · exact .inr (advances_context (e := .frame l cs .hole) (.frame .hole) (.inl hs))
    · subst Γ
      exact .inr (frame_pending hc hp)
  case refine_19 =>
    intro s A Γ es c r t hc hs hw ih hΓ hok
    exact ih hΓ hok
  case refine_20 =>
    intro s A Γ es c r fs hc hs ih hΓ hok
    exact ih hΓ hok
  case refine_22 =>
    intros
    exact .inl fun _ => ⟨[], .nil⟩
  case refine_23 =>
    intro s A Γ es hc r bs ns hh hb ihh ihb hΓ hok
    rcases ihh hΓ (bindings_runtimeOK_head hok) with ht | ha
    · have hk := terminal_kind hh ht
      cases ht with
      | ret => simp [Comp.kind, CTy.kind] at hk
      | fn => simp [Comp.kind, CTy.kind] at hk
      | handler =>
        rename_i hr cs
        rcases ihb hΓ hok.2 with hb | ⟨done, ns', hc', rest, heq, hd, ha⟩
        · exact .inl fun l => by
            obtain ⟨cs', hcs⟩ := hb l
            exact ⟨_, .cons hcs⟩
        · right
          refine ⟨.mk ns (.handler hr cs) :: done, ns', hc', rest, ?_, handlersDone_cons hd, ha⟩
          simp only [List.cons_append, heq]
    · exact .inr ⟨[], ns, hc, bs, rfl, by simp [HandlersDone], ha⟩

theorem progress (h : CompTy sig [] [] [] [] c r) (hok : RuntimeOK c) :
    Terminal c ∨ ∃ c', Step [] c c' := by
  rcases progress_general h rfl hok with ht | hs | hp
  · exact .inl ht
  · exact .inr (hs [])
  · cases hp with
    | perform _ hm _ _ => cases hm
    | abort _ hm => cases hm

theorem Included.refl (xs : List α) : Included xs xs := fun _ h => h

theorem Included.trans (h : Included xs ys) (h' : Included ys zs) : Included xs zs :=
  fun _ hx => h' _ (h _ hx)

theorem Included.cons (h : Included xs ys) : Included (x :: xs) (x :: ys) := by
  intro z hz
  rcases List.mem_cons.mp hz with rfl | hz
  · exact List.mem_cons_self
  · exact List.mem_cons_of_mem _ (h _ hz)

macro "abort_weaken" rec:ident sg:ident hh:ident bb:ident hi:ident : tactic => `(tactic| (
  refine $rec
    (motive_1 := fun s A Γ v t _ => ∀ B, Included A B → ValTy $sg s B Γ v t)
    (motive_2 := fun s A Γ vs ts _ => ∀ B, Included A B → ValsTy $sg s B Γ vs ts)
    (motive_3 := fun s A Γ es c r _ => ∀ B, Included A B → CompTy $sg s B Γ es c r)
    (motive_4 := fun s A Γ es r cs caps _ => ∀ B, Included A B → ClausesTy $sg s B Γ es r cs caps)
    (motive_5 := fun s A Γ es r bs _ => ∀ B, Included A B → BlockHandlersIndependent $sg s B Γ es r bs)
    (motive_6 := fun s A Γ es l r cs ns _ => ∀ B, Included A B → FrameClausesTy $sg s B Γ es l r cs ns)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ $hh $bb $hi
  · intros; apply ValTy.var <;> assumption
  · intros; apply ValTy.pure; assumption
  · intros; apply ValTy.cap; assumption
  · intro s A Γ vs ts hv ih B hi
    exact .tuple (ih B hi)
  · intro captures s r A Γ c hi hw hc ih B hAB
    exact .thunk hi hw (ih B hAB)
  · intros; exact .nil
  · intro s A Γ v t vs ts hv hvs ihv ihvs B hi
    exact .cons (ihv B hi) (ihvs B hi)
  · intros; apply CompTy.pure; assumption
  · intro s A Γ v t es hv ih B hi
    exact .ret (ih B hi)
  · intro s A Γ es c t b r hc hb ihc ihb B hi
    exact .letE (ihc B hi) (ihb B hi)
  · intro s A Γ v captures r es hv he ih B hi
    exact .force (ih B hi) he
  · intro s fs ts r A Γ b es hw hb ih B hi
    exact .fn hw (ih B hi)
  · intro s A Γ es f fs ts r vs hf he hv ihf ihv B hi
    exact .app (ihf B hi) he (ihv B hi)
  · intro s r A Γ es cs caps hw hn hc ih B hi
    exact .handler hw hn (ih B hi)
  · intro s r bs A Γ es b hw hn hh hb ihh ihb B hi
    exact .withE hw hn (ihh B hi) (fun l hf hs => ihb l hf hs B hi)
  · intro l r A s Γ v es t ha hm hv hw ih B hi
    exact .abortAt (hi _ ha) hm (ih B hi) hw
  · intro s A Γ c ref es op o vs hv he ho hvs hw ihv ihvs B hi
    exact .perform (ihv B hi) he ho (ihvs B hi) hw
  · intro s l r ns A Γ es cs b hf hw hn hc hb ihc ihb B hi
    exact .frame hf hw hn (ihc B hi) (ihb ((l, r) :: B) hi.cons)
  · intro s A Γ es c r t hc hs hw ih B hi
    exact .sub (ih B hi) hs hw
  · intro s A Γ es c r fs hc hs ih B hi
    exact .effects (ih B hi) hs
  · intro caps sigcs s r A Γ es declared sound complete bodies ih B hi
    exact .intro declared sound complete
      (fun cap op o b hc ho hm l hf => ih cap op o b hc ho hm l hf ((l, r) :: B) hi.cons)
  · intros; exact .nil
  · intro s A Γ es h r bs ns hh hb ihh ihb B hi
    exact .cons (ihh B hi) (ihb B hi)
  · intro ns cs l s r A Γ es complete sound bodies ih B hi
    exact .intro complete sound
      (fun a cap op o b hn ho hm => ih a cap op o b hn ho hm ((l, r) :: B) hi.cons)
))

theorem abort_weaken_val (h : ValTy sig s A Γ v t) (B : AbortEnv) (hi : Included A B) :
    ValTy sig s B Γ v t := by
  abort_weaken ValTy.rec sig h B hi

theorem abort_weaken_comp (h : CompTy sig s A Γ es c r) (B : AbortEnv) (hi : Included A B) :
    CompTy sig s B Γ es c r := by
  abort_weaken CompTy.rec sig h B hi

macro "scope_transport" rec:ident sg:ident hh:ident ss:ident hw:ident : tactic => `(tactic| (
  refine $rec
    (motive_1 := fun _ A Γ v t _ => ∀ s, VWF s t → ValTy $sg s A Γ v t)
    (motive_2 := fun _ A Γ vs ts _ => ∀ s, VWFs s ts → ValsTy $sg s A Γ vs ts)
    (motive_3 := fun _ _ _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ $hh $ss $hw
  all_goals try (intros; trivial)
  · intros; apply ValTy.var <;> assumption
  · intros; apply ValTy.pure; assumption
  · intro s l a c A Γ hm s' hw
    cases hw with
    | cap hm' => exact .cap hm'
  · intro s A Γ vs ts hv ih s' hw
    cases hw with
    | tuple hws => exact .tuple (ih s' hws)
  · intro captures s r A Γ c hi hw hc ih s' hw'
    cases hw' with
    | thunk hi' _ => exact .thunk hi' hw hc
  · intros; exact .nil
  · intro s A Γ v t vs ts hv hvs ihv ihvs s' hw
    cases hw with
    | cons hw hws => exact .cons (ihv s' hw) (ihvs s' hws)
))

theorem scope_transport_val (h : ValTy sig s A Γ v t) (s' : Scope) (hw : VWF s' t) :
    ValTy sig s' A Γ v t := by
  scope_transport ValTy.rec sig h s' hw

theorem scope_transport_vals (h : ValsTy sig s A Γ vs ts) (s' : Scope) (hw : VWFs s' ts) :
    ValsTy sig s' A Γ vs ts := by
  scope_transport ValsTy.rec sig h s' hw

theorem Included.append_left {s t : List α} (h : Included s t) (front : List α) :
    Included (front ++ s) (front ++ t) := by
  intro x hx
  rcases List.mem_append.mp hx with hx | hx
  · exact List.mem_append_left _ hx
  · exact List.mem_append_right _ (h _ hx)

theorem scope_labels_mono (h : Included s t) : Included (Scope.labels s) (Scope.labels t) := by
  intro l hl
  obtain ⟨r, hr, hl⟩ := List.mem_flatMap.mp hl
  exact List.mem_flatMap.mpr ⟨r, h r hr, hl⟩

theorem resumption_mono (h : Included s t) : Included (ResumptionScope s) (ResumptionScope t) := by
  intro r hr
  obtain ⟨hr, hf⟩ := List.mem_filter.mp hr
  exact List.mem_filter.mpr ⟨h r hr, hf⟩

macro "wf_mono" rec:ident hh:ident tt:ident hi:ident : tactic => `(tactic| (
  refine $rec
    (motive_1 := fun s v _ => ∀ t, Included s t → VWF t v)
    (motive_2 := fun s vs _ => ∀ t, Included s t → VWFs t vs)
    (motive_3 := fun s r _ => ∀ t, Included s t → CWF t r)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ $hh $tt $hi
  · intros; apply VWF.pure; assumption
  · intro c s hm t hi
    exact .cap (hi _ hm)
  · intro s vs hv ih t hi
    exact .tuple (ih t hi)
  · intro captures s r hc hw ih t hi
    exact .thunk (hc.trans hi) hw
  · intros; exact .nil
  · intro s v vs hv hvs ihv ihvs t hi
    exact .cons (ihv t hi) (ihvs t hi)
  · intro s v hv ih t hi
    exact .ret (ih t hi)
  · intro es s ts r he ht hr iht ihr t hi
    exact .fn (fun c hc => hi _ (he c hc)) (iht t hi) (ihr t hi)
  · intro s r caps hr ih t hi
    exact .handler (ih t hi)
))

theorem vwf_mono (h : VWF s v) (t : Scope) (hi : Included s t) : VWF t v := by
  wf_mono VWF.rec h t hi

theorem cwf_mono (h : CWF s r) (t : Scope) (hi : Included s t) : CWF t r := by
  wf_mono CWF.rec h t hi

macro "scope_weaken" rec:ident sg:ident hh:ident ff:ident tt:ident hi:ident : tactic => `(tactic| (
  refine $rec
    (motive_1 := fun s A Γ v r _ => ∀ t, Included s t → ValTy $sg t A Γ v r)
    (motive_2 := fun s A Γ vs rs _ => ∀ t, Included s t → ValsTy $sg t A Γ vs rs)
    (motive_3 := fun s A Γ es c r _ => FrameFree c → ∀ t, Included s t → CompTy $sg t A Γ es c r)
    (motive_4 := fun s A Γ es r cs caps _ => Clauses.FrameFree cs → ∀ t, Included s t → ClausesTy $sg t A Γ es r cs caps)
    (motive_5 := fun s A Γ es r bs _ => Bindings.FrameFree bs → ∀ t, Included s t → BlockHandlersIndependent $sg t A Γ es r bs)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ $hh $ff $tt $hi
  · intro Γ i r s A hv hw t hi
    exact .var hv (vwf_mono hw t hi)
  · intros; apply ValTy.pure; assumption
  · intro s l a c A Γ hm t hi
    exact .cap (hi _ hm)
  · intro s A Γ vs rs hv ih t hi
    exact .tuple (ih t hi)
  · intro captures s r A Γ c hc hw hb ih t hi
    exact .thunk (hc.trans hi) hw hb
  · intros; exact .nil
  · intro s A Γ v r vs rs hv hvs ihv ihvs t hi
    exact .cons (ihv t hi) (ihvs t hi)
  · intros; apply CompTy.pure; assumption
  · intro s A Γ v r es hv ih ff t hi
    exact .ret (ih t hi)
  · intro s A Γ es c r b q hc hb ihc ihb ff t hi
    exact .letE (ihc ff.1 t hi) (ihb ff.2 t hi)
  · intro s A Γ v captures r es hv he ih ff t hi
    exact .force (ih t hi) he
  · intro s fs ts r A Γ b es hw hb ih ff t hi
    exact .fn (cwf_mono hw t hi) (ih ff t hi)
  · intro s A Γ es f fs ts r vs hf he hv ihf ihv ff t hi
    exact .app (ihf ff.1 t hi) he (ihv t hi)
  · intro s r A Γ es cs caps hw hn hc ih ff t hi
    exact .handler (vwf_mono hw t hi) hn (ih ff t hi)
  · intro s r bs A Γ es b hw hn hh hb ihh ihb ff t hi
    refine .withE (vwf_mono hw t hi) hn (ihh ff.1 t hi) ?_
    intro l hf hl
    exact ihb l hf (fun hm => hl (scope_labels_mono hi _ hm))
      (instantiate_frameFree ff.2 (capValues_frameFree _ _))
      (capScope l (Bindings.names bs) ++ t) (hi.append_left _)
  · intro l r A s Γ v es q ha hm hv hw ih ff t hi
    exact .abortAt ha (hi _ hm) (ih t hi) (vwf_mono hw _ (resumption_mono hi))
  · intro s A Γ c ref es op o vs hv he ho hvs hw ihv ihvs ff t hi
    exact .perform (ihv t hi) he ho (ihvs t hi) (vwf_mono hw _ (resumption_mono hi))
  · intro s l r ns A Γ es cs b hf hw hn hc hb ihc ihb ff
    exact False.elim ff
  · intro s A Γ es c r q hc hs hw ih ff t hi
    exact .sub (ih ff t hi) hs (cwf_mono hw t hi)
  · intro s A Γ es c r fs hc hs ih ff t hi
    exact .effects (ih ff t hi) hs
  · intro caps cs s r A Γ es declared sound complete bodies ih ff t hi
    refine .intro declared sound complete ?_
    intro cap op o b hc ho hm l hl
    exact ih cap op o b hc ho hm l (fun hm => hl (scope_labels_mono hi _ hm))
      (labelAbort_frameFree_comp l b (clauses_frameFree_body ff hm))
      (.abort l :: t) hi.cons
  · intros; exact .nil
  · intro s A Γ es h r bs ns hh hb ihh ihb ff t hi
    exact .cons (ihh ff.1 t hi) (ihb ff.2 t hi)
  · intros; trivial
))

theorem scope_weaken_comp (h : CompTy sig s A Γ es c r) (ff : FrameFree c)
    (t : Scope) (hi : Included s t) : CompTy sig t A Γ es c r := by
  scope_weaken CompTy.rec sig h ff t hi

mutual
def Val.NoRawAbort : Val → Prop
  | .var _ | .pure _ | .cap _ _ _ => True
  | .tuple vs => Vals.NoRawAbort vs
  | .thunk c => NoRawAbort c
def Vals.NoRawAbort : List Val → Prop
  | [] => True
  | v :: vs => v.NoRawAbort ∧ Vals.NoRawAbort vs
def NoRawAbort : Comp → Prop
  | .pure _ | .handler _ _ => True
  | .ret v | .force v | .abortAt _ v => v.NoRawAbort
  | .letE c b => NoRawAbort c ∧ NoRawAbort b
  | .fn _ _ b => NoRawAbort b
  | .app c vs => NoRawAbort c ∧ Vals.NoRawAbort vs
  | .withE bs b => Bindings.NoRawAbort bs ∧ NoRawAbort b
  | .perform c _ vs => c.NoRawAbort ∧ Vals.NoRawAbort vs
  | .abort _ => False
  | .frame _ cs b => Clauses.NoRawAbort cs ∧ NoRawAbort b
def Clauses.NoRawAbort : List Clause → Prop
  | [] => True
  | .mk _ _ _ b :: cs => NoRawAbort b ∧ Clauses.NoRawAbort cs
def Bindings.NoRawAbort : List Binding → Prop
  | [] => True
  | .mk _ h :: bs => NoRawAbort h ∧ Bindings.NoRawAbort bs
end

mutual
theorem subst_noRawAbort_val (σ : Nat → Val) (v : Val)
    (h : (v.subst σ).NoRawAbort) : v.NoRawAbort := by
  cases v with
  | var i => trivial
  | pure v => trivial
  | cap l a c => trivial
  | tuple vs => exact subst_noRawAbort_vals σ vs h
  | thunk c => exact subst_noRawAbort_comp σ c h
theorem subst_noRawAbort_vals (σ : Nat → Val) (vs : List Val)
    (h : Vals.NoRawAbort (Vals.subst σ vs)) : Vals.NoRawAbort vs := by
  cases vs with
  | nil => trivial
  | cons v vs => exact ⟨subst_noRawAbort_val σ v h.1, subst_noRawAbort_vals σ vs h.2⟩
theorem subst_noRawAbort_comp (σ : Nat → Val) (c : Comp)
    (h : NoRawAbort (c.subst σ)) : NoRawAbort c := by
  cases c with
  | pure c => trivial
  | ret v => exact subst_noRawAbort_val σ v h
  | letE c b => exact ⟨subst_noRawAbort_comp σ c h.1, subst_noRawAbort_comp (upSubst 1 σ) b h.2⟩
  | force v => exact subst_noRawAbort_val σ v h
  | fn es ts b => exact subst_noRawAbort_comp (upSubst ts.length σ) b h
  | app c vs => exact ⟨subst_noRawAbort_comp σ c h.1, subst_noRawAbort_vals σ vs h.2⟩
  | handler r cs => trivial
  | withE bs b => exact ⟨subst_noRawAbort_bindings σ bs h.1,
      subst_noRawAbort_comp (upSubst (Bindings.names bs).length σ) b h.2⟩
  | perform c op vs => exact ⟨subst_noRawAbort_val σ c h.1, subst_noRawAbort_vals σ vs h.2⟩
  | abort v => exact h
  | abortAt l v => exact subst_noRawAbort_val σ v h
  | frame l cs b => exact ⟨subst_noRawAbort_clauses σ cs h.1, subst_noRawAbort_comp σ b h.2⟩
theorem subst_noRawAbort_clauses (σ : Nat → Val) (cs : List Clause)
    (h : Clauses.NoRawAbort (Clauses.subst σ cs)) : Clauses.NoRawAbort cs := by
  cases cs with
  | nil => trivial
  | cons c cs =>
    cases c with
    | mk cap op ts b => exact ⟨subst_noRawAbort_comp (upSubst ts.length σ) b h.1,
        subst_noRawAbort_clauses σ cs h.2⟩
theorem subst_noRawAbort_bindings (σ : Nat → Val) (bs : List Binding)
    (h : Bindings.NoRawAbort (Bindings.subst σ bs)) : Bindings.NoRawAbort bs := by
  cases bs with
  | nil => trivial
  | cons b bs =>
    cases b with
    | mk ns c => exact ⟨subst_noRawAbort_comp σ c h.1, subst_noRawAbort_bindings σ bs h.2⟩
end

mutual
theorem noRawAbort_label_val (v : Val) (h : v.NoRawAbort) (l : Nat) : v.labelAbort l = v := by
  cases v <;> simp only [Val.labelAbort]
  case tuple vs => rw [noRawAbort_label_vals vs h l]
  case thunk c => rw [noRawAbort_label_comp c h l]
theorem noRawAbort_label_vals (vs : List Val) (h : Vals.NoRawAbort vs) (l : Nat) :
    Vals.labelAbort l vs = vs := by
  cases vs with
  | nil => rfl
  | cons v vs => simp only [Vals.labelAbort, noRawAbort_label_val v h.1 l, noRawAbort_label_vals vs h.2 l]
theorem noRawAbort_label_comp (c : Comp) (h : NoRawAbort c) (l : Nat) : c.labelAbort l = c := by
  cases c <;> simp only [Comp.labelAbort]
  case ret v => rw [noRawAbort_label_val v h l]
  case letE c b => rw [noRawAbort_label_comp c h.1 l, noRawAbort_label_comp b h.2 l]
  case force v => rw [noRawAbort_label_val v h l]
  case fn es ts b => rw [noRawAbort_label_comp b h l]
  case app c vs => rw [noRawAbort_label_comp c h.1 l, noRawAbort_label_vals vs h.2 l]
  case withE bs b => rw [noRawAbort_label_bindings bs h.1 l, noRawAbort_label_comp b h.2 l]
  case perform c op vs => rw [noRawAbort_label_val c h.1 l, noRawAbort_label_vals vs h.2 l]
  case abort v => exact False.elim h
  case abortAt k v => rw [noRawAbort_label_val v h l]
  case frame k cs b => rw [noRawAbort_label_clauses cs h.1 l, noRawAbort_label_comp b h.2 l]
theorem noRawAbort_label_clauses (cs : List Clause) (h : Clauses.NoRawAbort cs) (l : Nat) :
    Clauses.labelAbort l cs = cs := by
  cases cs with
  | nil => rfl
  | cons c cs =>
    cases c with
    | mk cap op ts b => simp only [Clauses.labelAbort, noRawAbort_label_comp b h.1 l,
        noRawAbort_label_clauses cs h.2 l]
theorem noRawAbort_label_bindings (bs : List Binding) (h : Bindings.NoRawAbort bs) (l : Nat) :
    Bindings.labelAbort l bs = bs := by
  cases bs with
  | nil => rfl
  | cons b bs =>
    cases b with
    | mk ns c => simp only [Bindings.labelAbort, noRawAbort_label_comp c h.1 l,
        noRawAbort_label_bindings bs h.2 l]
end

theorem clauses_noRawAbort_iff : Clauses.NoRawAbort cs ↔
    ∀ a op ts b, Clause.mk a op ts b ∈ cs → NoRawAbort b := by
  induction cs with
  | nil => simp [Clauses.NoRawAbort]
  | cons c cs ih =>
    cases c
    simp only [Clauses.NoRawAbort, List.mem_cons, forall_eq_or_imp, Clause.mk.injEq]
    constructor
    · rintro ⟨h, hs⟩ a op ts b hm
      rcases hm with ⟨rfl, rfl, rfl, rfl⟩ | hm
      · exact h
      · exact ih.mp hs a op ts b hm
    · intro h
      exact ⟨h _ _ _ _ (Or.inl ⟨rfl, rfl, rfl, rfl⟩),
        ih.mpr (fun a op ts b hm => h a op ts b (Or.inr hm))⟩

macro "typed_noRawAbort" rec:ident hh:ident : tactic => `(tactic| (
  refine $rec
    (motive_1 := fun _ _ _ v _ _ => v.NoRawAbort)
    (motive_2 := fun _ _ _ vs _ _ => Vals.NoRawAbort vs)
    (motive_3 := fun _ _ _ _ c _ _ => NoRawAbort c)
    (motive_4 := fun _ _ _ _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ bs _ => Bindings.NoRawAbort bs)
    (motive_6 := fun _ _ _ _ _ _ cs _ _ => Clauses.NoRawAbort cs)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ $hh
  all_goals try (intros; trivial)
  all_goals try (intros; assumption)
  case refine_15 =>
    intro s r bs A Γ es b hw hn hh hb ihh ihb
    refine ⟨ihh, ?_⟩
    obtain ⟨l, hl⟩ := fresh_exists ((Comp.withE bs b).labels ++ Scope.labels s)
    have hf : Fresh l (.withE bs b) := fun hm => hl (List.mem_append_left _ hm)
    have hs : l ∉ Scope.labels s := fun hm => hl (List.mem_append_right _ hm)
    exact subst_noRawAbort_comp _ b (ihb l hf hs)
  case refine_24 =>
    intro ns cs l s r A Γ es complete sound bodies ih
    apply clauses_noRawAbort_iff.mpr
    intro a op ts b hm
    obtain ⟨cap, o, hn, ho, heq⟩ := sound a op ts b hm
    exact ih a cap op o b hn ho (by simpa only [heq] using hm)
))

theorem typed_noRawAbort_val (h : ValTy sig s A Γ v t) : v.NoRawAbort := by
  typed_noRawAbort ValTy.rec h

theorem typed_noRawAbort_comp (h : CompTy sig s A Γ es c r) : NoRawAbort c := by
  typed_noRawAbort CompTy.rec h

theorem names_rename (bs : List Binding) (ρ : Nat → Nat) :
    Bindings.names (Bindings.rename ρ bs) = Bindings.names bs := by
  induction bs with
  | nil => rfl
  | cons b bs ih => cases b; simp_all [Bindings.rename, Bindings.names, Binding.names]

theorem names_subst (bs : List Binding) (σ : Nat → Val) :
    Bindings.names (Bindings.subst σ bs) = Bindings.names bs := by
  induction bs with
  | nil => rfl
  | cons b bs ih => cases b; simp_all [Bindings.subst, Bindings.names, Binding.names]

theorem upRen_comp (n : Nat) (ρ τ : Nat → Nat) :
    (fun i => Core.upRen n τ (Core.upRen n ρ i)) = Core.upRen n (fun i => τ (ρ i)) := by
  funext i
  by_cases hi : i < n
  · simp [Core.upRen, hi]
  · have hn : ¬n + ρ (i - n) < n := by omega
    simp [Core.upRen, hi, hn]

mutual
theorem rename_rename_val (v : Val) (ρ τ : Nat → Nat) :
    (v.rename ρ).rename τ = v.rename (fun i => τ (ρ i)) := by
  cases v with
  | var i => rfl
  | pure v => rfl
  | cap l a cap => rfl
  | tuple vs => exact congrArg Val.tuple (rename_rename_vals vs ρ τ)
  | thunk c => exact congrArg Val.thunk (rename_rename_comp c ρ τ)
theorem rename_rename_vals (vs : List Val) (ρ τ : Nat → Nat) :
    Vals.rename τ (Vals.rename ρ vs) = Vals.rename (fun i => τ (ρ i)) vs := by
  cases vs with
  | nil => rfl
  | cons v vs => simp only [Vals.rename, rename_rename_val v ρ τ, rename_rename_vals vs ρ τ]
theorem rename_rename_comp (c : Comp) (ρ τ : Nat → Nat) :
    (c.rename ρ).rename τ = c.rename (fun i => τ (ρ i)) := by
  cases c with
  | pure c => rfl
  | ret v => exact congrArg Comp.ret (rename_rename_val v ρ τ)
  | letE c b =>
    simp only [Comp.rename, rename_rename_comp c ρ τ,
      rename_rename_comp b (Core.upRen 1 ρ) (Core.upRen 1 τ), upRen_comp]
  | force v => exact congrArg Comp.force (rename_rename_val v ρ τ)
  | fn es ts b =>
    simp only [Comp.rename, rename_rename_comp b (Core.upRen ts.length ρ) (Core.upRen ts.length τ), upRen_comp]
  | app c vs => simp only [Comp.rename, rename_rename_comp c ρ τ, rename_rename_vals vs ρ τ]
  | handler r cs => simp only [Comp.rename, rename_rename_clauses cs ρ τ]
  | withE bs b => simp only [Comp.rename, names_rename, rename_rename_bindings bs ρ τ,
      rename_rename_comp b (Core.upRen (Bindings.names bs).length ρ) (Core.upRen (Bindings.names bs).length τ), upRen_comp]
  | perform c op vs => simp only [Comp.rename, rename_rename_val c ρ τ, rename_rename_vals vs ρ τ]
  | abort v => exact congrArg Comp.abort (rename_rename_val v ρ τ)
  | abortAt l v => exact congrArg (Comp.abortAt l) (rename_rename_val v ρ τ)
  | frame l cs b => simp only [Comp.rename, rename_rename_clauses cs ρ τ, rename_rename_comp b ρ τ]
theorem rename_rename_clauses (cs : List Clause) (ρ τ : Nat → Nat) :
    Clauses.rename τ (Clauses.rename ρ cs) = Clauses.rename (fun i => τ (ρ i)) cs := by
  cases cs with
  | nil => rfl
  | cons c cs =>
    cases c with
    | mk cap op ts b =>
      simp only [Clauses.rename, rename_rename_comp b (Core.upRen ts.length ρ) (Core.upRen ts.length τ),
        upRen_comp, rename_rename_clauses cs ρ τ]
theorem rename_rename_bindings (bs : List Binding) (ρ τ : Nat → Nat) :
    Bindings.rename τ (Bindings.rename ρ bs) = Bindings.rename (fun i => τ (ρ i)) bs := by
  cases bs with
  | nil => rfl
  | cons b bs =>
    cases b with
    | mk ns c => simp only [Bindings.rename, rename_rename_comp c ρ τ, rename_rename_bindings bs ρ τ]
end

mutual
theorem labels_rename_val (v : Val) (ρ : Nat → Nat) : (v.rename ρ).labels = v.labels := by
  cases v with
  | var i => rfl
  | pure v => rfl
  | cap l a cap => rfl
  | tuple vs => exact labels_rename_vals vs ρ
  | thunk c => exact labels_rename_comp c ρ
theorem labels_rename_vals (vs : List Val) (ρ : Nat → Nat) :
    Vals.labels (Vals.rename ρ vs) = Vals.labels vs := by
  cases vs with
  | nil => rfl
  | cons v vs => simp only [Vals.rename, Vals.labels, labels_rename_val v ρ, labels_rename_vals vs ρ]
theorem labels_rename_comp (c : Comp) (ρ : Nat → Nat) : (c.rename ρ).labels = c.labels := by
  cases c <;> simp only [Comp.rename, Comp.labels]
  case ret v => exact labels_rename_val v ρ
  case letE c b => rw [labels_rename_comp c ρ, labels_rename_comp b (Core.upRen 1 ρ)]
  case force v => exact labels_rename_val v ρ
  case fn es ts b => rw [labels_rename_comp b (Core.upRen ts.length ρ)]
  case app c vs => rw [labels_rename_comp c ρ, labels_rename_vals vs ρ]
  case handler r cs => rw [labels_rename_clauses cs ρ]
  case withE bs b => rw [labels_rename_bindings bs ρ, labels_rename_comp b (Core.upRen (Bindings.names bs).length ρ)]
  case perform c op vs => rw [labels_rename_val c ρ, labels_rename_vals vs ρ]
  case abort v => exact labels_rename_val v ρ
  case abortAt l v => rw [labels_rename_val v ρ]
  case frame l cs b => rw [labels_rename_clauses cs ρ, labels_rename_comp b ρ]
theorem labels_rename_clauses (cs : List Clause) (ρ : Nat → Nat) :
    Clauses.labels (Clauses.rename ρ cs) = Clauses.labels cs := by
  cases cs with
  | nil => rfl
  | cons c cs =>
    cases c with
    | mk cap op ts b => simp only [Clauses.rename, Clauses.labels,
        labels_rename_comp b (Core.upRen ts.length ρ), labels_rename_clauses cs ρ]
theorem labels_rename_bindings (bs : List Binding) (ρ : Nat → Nat) :
    Bindings.labels (Bindings.rename ρ bs) = Bindings.labels bs := by
  cases bs with
  | nil => rfl
  | cons b bs =>
    cases b with
    | mk ns c => simp only [Bindings.rename, Bindings.labels, labels_rename_comp c ρ, labels_rename_bindings bs ρ]
end

theorem upSubst_rename (n : Nat) (σ : Nat → Val) (ρ : Nat → Nat) :
    (fun i => (upSubst n σ i).rename (Core.upRen n ρ)) =
      upSubst n (fun i => (σ i).rename ρ) := by
  funext i
  by_cases hi : i < n
  · simp [upSubst, Core.upRen, hi, Val.rename]
  · simp only [upSubst, hi, ↓reduceIte, rename_rename_val]
    congr 1
    funext j
    simp [Core.upRen, show ¬n + j < n by omega]

mutual
theorem rename_subst_val (v : Val) (σ : Nat → Val) (ρ : Nat → Nat) :
    (v.subst σ).rename ρ = v.subst (fun i => (σ i).rename ρ) := by
  cases v with
  | var i => rfl
  | pure v => rfl
  | cap l a cap => rfl
  | tuple vs => exact congrArg Val.tuple (rename_subst_vals vs σ ρ)
  | thunk c => exact congrArg Val.thunk (rename_subst_comp c σ ρ)
theorem rename_subst_vals (vs : List Val) (σ : Nat → Val) (ρ : Nat → Nat) :
    Vals.rename ρ (Vals.subst σ vs) = Vals.subst (fun i => (σ i).rename ρ) vs := by
  cases vs with
  | nil => rfl
  | cons v vs => simp only [Vals.rename, Vals.subst, rename_subst_val v σ ρ, rename_subst_vals vs σ ρ]
theorem rename_subst_comp (c : Comp) (σ : Nat → Val) (ρ : Nat → Nat) :
    (c.subst σ).rename ρ = c.subst (fun i => (σ i).rename ρ) := by
  cases c with
  | pure c => rfl
  | ret v => exact congrArg Comp.ret (rename_subst_val v σ ρ)
  | letE c b => simp only [Comp.rename, Comp.subst, rename_subst_comp c σ ρ,
      rename_subst_comp b (upSubst 1 σ) (Core.upRen 1 ρ), upSubst_rename]
  | force v => exact congrArg Comp.force (rename_subst_val v σ ρ)
  | fn es ts b => simp only [Comp.rename, Comp.subst,
      rename_subst_comp b (upSubst ts.length σ) (Core.upRen ts.length ρ), upSubst_rename]
  | app c vs => simp only [Comp.rename, Comp.subst, rename_subst_comp c σ ρ, rename_subst_vals vs σ ρ]
  | handler r cs => simp only [Comp.rename, Comp.subst, rename_subst_clauses cs σ ρ]
  | withE bs b => simp only [Comp.rename, Comp.subst, names_subst, rename_subst_bindings bs σ ρ,
      rename_subst_comp b (upSubst (Bindings.names bs).length σ) (Core.upRen (Bindings.names bs).length ρ), upSubst_rename]
  | perform c op vs => simp only [Comp.rename, Comp.subst, rename_subst_val c σ ρ, rename_subst_vals vs σ ρ]
  | abort v => exact congrArg Comp.abort (rename_subst_val v σ ρ)
  | abortAt l v => exact congrArg (Comp.abortAt l) (rename_subst_val v σ ρ)
  | frame l cs b => simp only [Comp.rename, Comp.subst, rename_subst_clauses cs σ ρ, rename_subst_comp b σ ρ]
theorem rename_subst_clauses (cs : List Clause) (σ : Nat → Val) (ρ : Nat → Nat) :
    Clauses.rename ρ (Clauses.subst σ cs) = Clauses.subst (fun i => (σ i).rename ρ) cs := by
  cases cs with
  | nil => rfl
  | cons c cs =>
    cases c with
    | mk cap op ts b => simp only [Clauses.rename, Clauses.subst,
        rename_subst_comp b (upSubst ts.length σ) (Core.upRen ts.length ρ),
        upSubst_rename, rename_subst_clauses cs σ ρ]
theorem rename_subst_bindings (bs : List Binding) (σ : Nat → Val) (ρ : Nat → Nat) :
    Bindings.rename ρ (Bindings.subst σ bs) = Bindings.subst (fun i => (σ i).rename ρ) bs := by
  cases bs with
  | nil => rfl
  | cons b bs =>
    cases b with
    | mk ns c => simp only [Bindings.rename, Bindings.subst, rename_subst_comp c σ ρ, rename_subst_bindings bs σ ρ]
end

theorem upSubst_upRen (n : Nat) (σ : Nat → Val) (ρ : Nat → Nat) :
    (fun i => upSubst n σ (Core.upRen n ρ i)) = upSubst n (fun i => σ (ρ i)) := by
  funext i
  by_cases hi : i < n
  · simp [upSubst, Core.upRen, hi]
  · simp [upSubst, Core.upRen, hi, show ¬n + ρ (i - n) < n by omega]

mutual
theorem subst_rename_val (v : Val) (ρ : Nat → Nat) (σ : Nat → Val) :
    (v.rename ρ).subst σ = v.subst (fun i => σ (ρ i)) := by
  cases v with
  | var i => rfl
  | pure v => rfl
  | cap l a cap => rfl
  | tuple vs => exact congrArg Val.tuple (subst_rename_vals vs ρ σ)
  | thunk c => exact congrArg Val.thunk (subst_rename_comp c ρ σ)
theorem subst_rename_vals (vs : List Val) (ρ : Nat → Nat) (σ : Nat → Val) :
    Vals.subst σ (Vals.rename ρ vs) = Vals.subst (fun i => σ (ρ i)) vs := by
  cases vs with
  | nil => rfl
  | cons v vs => simp only [Vals.rename, Vals.subst, subst_rename_val v ρ σ, subst_rename_vals vs ρ σ]
theorem subst_rename_comp (c : Comp) (ρ : Nat → Nat) (σ : Nat → Val) :
    (c.rename ρ).subst σ = c.subst (fun i => σ (ρ i)) := by
  cases c with
  | pure c => rfl
  | ret v => exact congrArg Comp.ret (subst_rename_val v ρ σ)
  | letE c b => simp only [Comp.rename, Comp.subst, subst_rename_comp c ρ σ,
      subst_rename_comp b (Core.upRen 1 ρ) (upSubst 1 σ), upSubst_upRen]
  | force v => exact congrArg Comp.force (subst_rename_val v ρ σ)
  | fn es ts b => simp only [Comp.rename, Comp.subst,
      subst_rename_comp b (Core.upRen ts.length ρ) (upSubst ts.length σ), upSubst_upRen]
  | app c vs => simp only [Comp.rename, Comp.subst, subst_rename_comp c ρ σ, subst_rename_vals vs ρ σ]
  | handler r cs => simp only [Comp.rename, Comp.subst, subst_rename_clauses cs ρ σ]
  | withE bs b => simp only [Comp.rename, Comp.subst, names_rename, subst_rename_bindings bs ρ σ,
      subst_rename_comp b (Core.upRen (Bindings.names bs).length ρ) (upSubst (Bindings.names bs).length σ), upSubst_upRen]
  | perform c op vs => simp only [Comp.rename, Comp.subst, subst_rename_val c ρ σ, subst_rename_vals vs ρ σ]
  | abort v => exact congrArg Comp.abort (subst_rename_val v ρ σ)
  | abortAt l v => exact congrArg (Comp.abortAt l) (subst_rename_val v ρ σ)
  | frame l cs b => simp only [Comp.rename, Comp.subst, subst_rename_clauses cs ρ σ, subst_rename_comp b ρ σ]
theorem subst_rename_clauses (cs : List Clause) (ρ : Nat → Nat) (σ : Nat → Val) :
    Clauses.subst σ (Clauses.rename ρ cs) = Clauses.subst (fun i => σ (ρ i)) cs := by
  cases cs with
  | nil => rfl
  | cons c cs =>
    cases c with
    | mk cap op ts b => simp only [Clauses.rename, Clauses.subst,
        subst_rename_comp b (Core.upRen ts.length ρ) (upSubst ts.length σ),
        upSubst_upRen, subst_rename_clauses cs ρ σ]
theorem subst_rename_bindings (bs : List Binding) (ρ : Nat → Nat) (σ : Nat → Val) :
    Bindings.subst σ (Bindings.rename ρ bs) = Bindings.subst (fun i => σ (ρ i)) bs := by
  cases bs with
  | nil => rfl
  | cons b bs =>
    cases b with
    | mk ns c => simp only [Bindings.rename, Bindings.subst, subst_rename_comp c ρ σ, subst_rename_bindings bs ρ σ]
end

theorem names_label (bs : List Binding) (l : Nat) :
    Bindings.names (Bindings.labelAbort l bs) = Bindings.names bs := by
  induction bs with
  | nil => rfl
  | cons b bs ih => cases b; simp_all [Bindings.labelAbort, Bindings.names, Binding.names]

mutual
theorem rename_label_val (v : Val) (l : Nat) (ρ : Nat → Nat) :
    (v.labelAbort l).rename ρ = (v.rename ρ).labelAbort l := by
  cases v with
  | var i => rfl
  | pure v => rfl
  | cap k a cap => rfl
  | tuple vs => exact congrArg Val.tuple (rename_label_vals vs l ρ)
  | thunk c => exact congrArg Val.thunk (rename_label_comp c l ρ)
theorem rename_label_vals (vs : List Val) (l : Nat) (ρ : Nat → Nat) :
    Vals.rename ρ (Vals.labelAbort l vs) = Vals.labelAbort l (Vals.rename ρ vs) := by
  cases vs with
  | nil => rfl
  | cons v vs => simp only [Vals.rename, Vals.labelAbort, rename_label_val v l ρ, rename_label_vals vs l ρ]
theorem rename_label_comp (c : Comp) (l : Nat) (ρ : Nat → Nat) :
    (c.labelAbort l).rename ρ = (c.rename ρ).labelAbort l := by
  cases c with
  | pure c => rfl
  | ret v => exact congrArg Comp.ret (rename_label_val v l ρ)
  | letE c b => simp only [Comp.rename, Comp.labelAbort, rename_label_comp c l ρ,
      rename_label_comp b l (Core.upRen 1 ρ)]
  | force v => exact congrArg Comp.force (rename_label_val v l ρ)
  | fn es ts b => simp only [Comp.rename, Comp.labelAbort, rename_label_comp b l (Core.upRen ts.length ρ)]
  | app c vs => simp only [Comp.rename, Comp.labelAbort, rename_label_comp c l ρ, rename_label_vals vs l ρ]
  | handler r cs => rfl
  | withE bs b => simp only [Comp.rename, Comp.labelAbort, names_label,
      rename_label_bindings bs l ρ, rename_label_comp b l (Core.upRen (Bindings.names bs).length ρ)]
  | perform c op vs => simp only [Comp.rename, Comp.labelAbort, rename_label_val c l ρ, rename_label_vals vs l ρ]
  | abort v => exact congrArg (Comp.abortAt l) (rename_label_val v l ρ)
  | abortAt k v => exact congrArg (Comp.abortAt k) (rename_label_val v l ρ)
  | frame k cs b => simp only [Comp.rename, Comp.labelAbort, rename_label_clauses cs l ρ, rename_label_comp b l ρ]
theorem rename_label_clauses (cs : List Clause) (l : Nat) (ρ : Nat → Nat) :
    Clauses.rename ρ (Clauses.labelAbort l cs) = Clauses.labelAbort l (Clauses.rename ρ cs) := by
  cases cs with
  | nil => rfl
  | cons c cs =>
    cases c with
    | mk cap op ts b => simp only [Clauses.rename, Clauses.labelAbort,
        rename_label_comp b l (Core.upRen ts.length ρ), rename_label_clauses cs l ρ]
theorem rename_label_bindings (bs : List Binding) (l : Nat) (ρ : Nat → Nat) :
    Bindings.rename ρ (Bindings.labelAbort l bs) = Bindings.labelAbort l (Bindings.rename ρ bs) := by
  cases bs with
  | nil => rfl
  | cons b bs =>
    cases b with
    | mk ns c => simp only [Bindings.rename, Bindings.labelAbort, rename_label_comp c l ρ, rename_label_bindings bs l ρ]
end


def ClosedValues (vs : List Val) : Prop := ∀ v ∈ vs, ∀ ρ, v.rename ρ = v

theorem capValues_closed (l : Nat) (ns : List (String × String)) : ClosedValues (capValues l ns) := by
  intro v hv ρ
  obtain ⟨⟨a, cap⟩, hm, rfl⟩ := List.mem_map.mp hv
  rfl

theorem rename_instantiate (b : Comp) (vs : List Val) (hc : ClosedValues vs) (ρ : Nat → Nat) :
    (instantiate b vs).rename ρ = instantiate (b.rename (Core.upRen vs.length ρ)) vs := by
  simp only [instantiate, rename_subst_comp, subst_rename_comp]
  congr 1
  funext i
  by_cases hi : i < vs.length
  · simp only [Core.upRen, hi, ↓reduceIte, List.getElem?_eq_getElem hi, Option.getD_some]
    exact hc _ (List.getElem_mem hi) ρ
  · have hlarge : vs.length ≤ i := by omega
    have hn : vs.length ≤ vs.length + ρ (i - vs.length) := by omega
    simp [Core.upRen, hi, List.getElem?_eq_none hlarge, List.getElem?_eq_none hn, Val.rename]

def Clause.rename (ρ : Nat → Nat) : Clause → Clause
  | .mk cap op ts b => .mk cap op ts (b.rename (Core.upRen ts.length ρ))

theorem clauses_rename_map (cs : List Clause) (ρ : Nat → Nat) :
    Clauses.rename ρ cs = cs.map (Clause.rename ρ) := by
  induction cs with
  | nil => rfl
  | cons c cs ih => cases c; simp only [Clauses.rename, Clause.rename, List.map_cons, ih]

macro "rename_typed" rec:ident sg:ident hh:ident rr:ident hv:ident : tactic => `(tactic| (
  refine $rec
    (motive_1 := fun s A Γ v t _ => ∀ Γ' ρ, (∀ i t, Γ[i]? = some t → Γ'[ρ i]? = some t) → ValTy $sg s A Γ' (v.rename ρ) t)
    (motive_2 := fun s A Γ vs ts _ => ∀ Γ' ρ, (∀ i t, Γ[i]? = some t → Γ'[ρ i]? = some t) → ValsTy $sg s A Γ' (Vals.rename ρ vs) ts)
    (motive_3 := fun s A Γ es c r _ => ∀ Γ' ρ, (∀ i t, Γ[i]? = some t → Γ'[ρ i]? = some t) → CompTy $sg s A Γ' es (c.rename ρ) r)
    (motive_4 := fun s A Γ es r cs caps _ => ∀ Γ' ρ, (∀ i t, Γ[i]? = some t → Γ'[ρ i]? = some t) → ClausesTy $sg s A Γ' es r (Clauses.rename ρ cs) caps)
    (motive_5 := fun s A Γ es r bs _ => ∀ Γ' ρ, (∀ i t, Γ[i]? = some t → Γ'[ρ i]? = some t) → BlockHandlersIndependent $sg s A Γ' es r (Bindings.rename ρ bs))
    (motive_6 := fun s A Γ es l r cs ns _ => ∀ Γ' ρ, (∀ i t, Γ[i]? = some t → Γ'[ρ i]? = some t) → FrameClausesTy $sg s A Γ' es l r (Clauses.rename ρ cs) ns)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ $hh _ $rr $hv
  · intro Γ i t s A hi hw Γ' ρ hv
    exact .var (hv i t hi) hw
  · intros; apply ValTy.pure; assumption
  · intros; apply ValTy.cap; assumption
  · intro s A Γ vs ts hv ih Γ' ρ hρ
    exact .tuple (ih Γ' ρ hρ)
  · intro captures s r A Γ c hc hw hb ih Γ' ρ hρ
    exact .thunk hc hw (ih Γ' ρ hρ)
  · intros; exact .nil
  · intro s A Γ v t vs ts hv hvs ihv ihvs Γ' ρ hρ
    exact .cons (ihv Γ' ρ hρ) (ihvs Γ' ρ hρ)
  · intros; apply CompTy.pure; assumption
  · intro s A Γ v t es hv ih Γ' ρ hρ
    exact .ret (ih Γ' ρ hρ)
  · intro s A Γ es c t b r hc hb ihc ihb Γ' ρ hρ
    exact .letE (ihc Γ' ρ hρ) (ihb (t :: Γ') (Core.upRen 1 ρ) (Core.upRen_lookup hρ [t]))
  · intro s A Γ v captures r es hv he ih Γ' ρ hρ
    exact .force (ih Γ' ρ hρ) he
  · intro s fs ts r A Γ b es hw hb ih Γ' ρ hρ
    exact .fn hw (ih (ts ++ Γ') (Core.upRen ts.length ρ) (Core.upRen_lookup hρ ts))
  · intro s A Γ es f fs ts r vs hf he hv ihf ihv Γ' ρ hρ
    exact .app (ihf Γ' ρ hρ) he (ihv Γ' ρ hρ)
  · intro s r A Γ es cs caps hw hn hc ih Γ' ρ hρ
    exact .handler hw hn (ih Γ' ρ hρ)
  · intro s r bs A Γ es b hw hn hh hb ihh ihb Γ' ρ hρ
    simp only [Comp.rename]
    refine .withE hw (by simpa only [names_rename] using hn) (ihh Γ' ρ hρ) ?_
    intro l hf hs
    have hf' : Fresh l (.withE bs b) := by
      simpa only [Fresh, Comp.labels, labels_rename_bindings, labels_rename_comp] using hf
    have hi := ihb l hf' hs Γ' ρ hρ
    rw [rename_instantiate b (capValues l (Bindings.names bs))
      (capValues_closed l (Bindings.names bs)) ρ] at hi
    simpa only [names_rename, capValues, List.length_map] using hi
  · intro l r A s Γ v es t ha hm hv hw ih Γ' ρ hρ
    exact .abortAt ha hm (ih Γ' ρ hρ) hw
  · intro s A Γ c ref es op o vs hv he ho hvs hw ihv ihvs Γ' ρ hρ
    exact .perform (ihv Γ' ρ hρ) he ho (ihvs Γ' ρ hρ) hw
  · intro s l r ns A Γ es cs b hf hw hn hc hb ihc ihb Γ' ρ hρ
    exact .frame hf hw hn (ihc Γ' ρ hρ) (ihb Γ' ρ hρ)
  · intro s A Γ es c r t hc hs hw ih Γ' ρ hρ
    exact .sub (ih Γ' ρ hρ) hs hw
  · intro s A Γ es c r fs hc hs ih Γ' ρ hρ
    exact .effects (ih Γ' ρ hρ) hs
  · intro caps cs s r A Γ es declared sound complete bodies ih Γ' ρ hρ
    refine .intro declared ?_ ?_ ?_
    · intro cap op ts b hm
      obtain ⟨cl, hold, he⟩ := List.mem_map.mp ((clauses_rename_map cs ρ) ▸ hm)
      cases cl with
      | mk cap' op' ts' b' =>
        cases he
        exact sound _ _ _ b' hold
    · intro cap hc op o ho
      obtain ⟨b, hb⟩ := complete cap hc op o ho
      exact ⟨b.rename (Core.upRen o.params.length ρ),
        (clauses_rename_map cs ρ).symm ▸ List.mem_map.mpr ⟨_, hb, rfl⟩⟩
    · intro cap op o b hc ho hm l hf
      obtain ⟨cl, hold, he⟩ := List.mem_map.mp ((clauses_rename_map cs ρ) ▸ hm)
      cases cl with
      | mk cap' op' ts' b' =>
        cases he
        simpa only [rename_label_comp] using ih cap op o b' hc ho hold l hf
          (o.params ++ Γ') (Core.upRen o.params.length ρ) (Core.upRen_lookup hρ o.params)
  · intros; exact .nil
  · intro s A Γ es h r bs ns hh hb ihh ihb Γ' ρ hρ
    exact .cons (ihh Γ' ρ hρ) (ihb Γ' ρ hρ)
  · intro ns cs l s r A Γ es complete sound bodies ih Γ' ρ hρ
    refine .intro ?_ ?_ ?_
    · intro a cap hn op o ho
      obtain ⟨b, hb⟩ := complete a cap hn op o ho
      exact ⟨b.rename (Core.upRen o.params.length ρ),
        (clauses_rename_map cs ρ).symm ▸ List.mem_map.mpr ⟨_, hb, rfl⟩⟩
    · intro a op ts b hm
      obtain ⟨cl, hold, he⟩ := List.mem_map.mp ((clauses_rename_map cs ρ) ▸ hm)
      cases cl with
      | mk cap' op' ts' b' =>
        cases he
        exact sound _ _ _ b' hold
    · intro a cap op o b hn ho hm
      obtain ⟨cl, hold, he⟩ := List.mem_map.mp ((clauses_rename_map cs ρ) ▸ hm)
      cases cl with
      | mk cap' op' ts' b' =>
        cases he
        exact ih a cap op o b' hn ho hold (o.params ++ Γ') (Core.upRen o.params.length ρ)
          (Core.upRen_lookup hρ o.params)
))

theorem rename_val (h : ValTy sig s A Γ v t) (ρ : Nat → Nat)
    (hv : ∀ i t, Γ[i]? = some t → Γ'[ρ i]? = some t) :
    ValTy sig s A Γ' (v.rename ρ) t := by
  rename_typed ValTy.rec sig h ρ hv

theorem rename_comp (h : CompTy sig s A Γ es c r) (ρ : Nat → Nat)
    (hv : ∀ i t, Γ[i]? = some t → Γ'[ρ i]? = some t) :
    CompTy sig s A Γ' es (c.rename ρ) r := by
  rename_typed CompTy.rec sig h ρ hv

theorem upSubst_identity (n : Nat) : upSubst n Val.var = Val.var := by
  funext i
  by_cases hi : i < n
  · simp [upSubst, hi]
  · simp [upSubst, hi, Val.rename, Nat.add_sub_of_le (Nat.le_of_not_lt hi)]

mutual
theorem subst_identity_val (v : Val) : v.subst Val.var = v := by
  cases v with
  | var i => rfl
  | pure v => rfl
  | cap k a cap => rfl
  | tuple vs => exact congrArg Val.tuple (subst_identity_vals vs)
  | thunk c => exact congrArg Val.thunk (subst_identity_comp c)
theorem subst_identity_vals (vs : List Val) : Vals.subst Val.var vs = vs := by
  cases vs with
  | nil => rfl
  | cons v vs => simp only [Vals.subst, subst_identity_val v, subst_identity_vals vs]
theorem subst_identity_comp (c : Comp) : c.subst Val.var = c := by
  cases c with
  | pure c => rfl
  | ret v => exact congrArg Comp.ret (subst_identity_val v)
  | letE c b => simp only [Comp.subst, upSubst_identity, subst_identity_comp c, subst_identity_comp b]
  | force v => exact congrArg Comp.force (subst_identity_val v)
  | fn es ts b => simp only [Comp.subst, upSubst_identity, subst_identity_comp b]
  | app c vs => simp only [Comp.subst, subst_identity_comp c, subst_identity_vals vs]
  | handler r cs => simp only [Comp.subst, subst_identity_clauses cs]
  | withE bs b => simp only [Comp.subst, upSubst_identity, subst_identity_bindings bs, subst_identity_comp b]
  | perform c op vs => simp only [Comp.subst, subst_identity_val c, subst_identity_vals vs]
  | abort v => exact congrArg Comp.abort (subst_identity_val v)
  | abortAt k v => exact congrArg (Comp.abortAt k) (subst_identity_val v)
  | frame k cs b => simp only [Comp.subst, subst_identity_clauses cs, subst_identity_comp b]
theorem subst_identity_clauses (cs : List Clause) : Clauses.subst Val.var cs = cs := by
  cases cs with
  | nil => rfl
  | cons c cs =>
    cases c with
    | mk cap op ts b => simp only [Clauses.subst, upSubst_identity, subst_identity_comp b, subst_identity_clauses cs]
theorem subst_identity_bindings (bs : List Binding) : Bindings.subst Val.var bs = bs := by
  cases bs with
  | nil => rfl
  | cons b bs =>
    cases b with
    | mk ns c => simp only [Bindings.subst, subst_identity_comp c, subst_identity_bindings bs]
end

theorem upSubst_comp (n : Nat) (σ τ : Nat → Val) :
    (fun i => (upSubst n σ i).subst (upSubst n τ)) =
      upSubst n (fun i => (σ i).subst τ) := by
  funext i
  by_cases hi : i < n
  · simp [upSubst, hi, Val.subst]
  · simp only [upSubst, hi, ↓reduceIte, subst_rename_val, rename_subst_val]
    congr 1
    funext j
    simp [upSubst, show ¬n + j < n by omega]

mutual
theorem subst_subst_val (v : Val) (σ τ : Nat → Val) :
    (v.subst σ).subst τ = v.subst (fun i => (σ i).subst τ) := by
  cases v with
  | var i => rfl
  | pure v => rfl
  | cap k a cap => rfl
  | tuple vs => exact congrArg Val.tuple (subst_subst_vals vs σ τ)
  | thunk c => exact congrArg Val.thunk (subst_subst_comp c σ τ)
theorem subst_subst_vals (vs : List Val) (σ τ : Nat → Val) :
    Vals.subst τ (Vals.subst σ vs) = Vals.subst (fun i => (σ i).subst τ) vs := by
  cases vs with
  | nil => rfl
  | cons v vs => simp only [Vals.subst, subst_subst_val v σ τ, subst_subst_vals vs σ τ]
theorem subst_subst_comp (c : Comp) (σ τ : Nat → Val) :
    (c.subst σ).subst τ = c.subst (fun i => (σ i).subst τ) := by
  cases c with
  | pure c => rfl
  | ret v => exact congrArg Comp.ret (subst_subst_val v σ τ)
  | letE c b => simp only [Comp.subst, subst_subst_comp c σ τ,
      subst_subst_comp b (upSubst 1 σ) (upSubst 1 τ), upSubst_comp]
  | force v => exact congrArg Comp.force (subst_subst_val v σ τ)
  | fn es ts b => simp only [Comp.subst, subst_subst_comp b (upSubst ts.length σ) (upSubst ts.length τ), upSubst_comp]
  | app c vs => simp only [Comp.subst, subst_subst_comp c σ τ, subst_subst_vals vs σ τ]
  | handler r cs => simp only [Comp.subst, subst_subst_clauses cs σ τ]
  | withE bs b => simp only [Comp.subst, names_subst, subst_subst_bindings bs σ τ,
      subst_subst_comp b (upSubst (Bindings.names bs).length σ) (upSubst (Bindings.names bs).length τ), upSubst_comp]
  | perform c op vs => simp only [Comp.subst, subst_subst_val c σ τ, subst_subst_vals vs σ τ]
  | abort v => exact congrArg Comp.abort (subst_subst_val v σ τ)
  | abortAt k v => exact congrArg (Comp.abortAt k) (subst_subst_val v σ τ)
  | frame k cs b => simp only [Comp.subst, subst_subst_clauses cs σ τ, subst_subst_comp b σ τ]
theorem subst_subst_clauses (cs : List Clause) (σ τ : Nat → Val) :
    Clauses.subst τ (Clauses.subst σ cs) = Clauses.subst (fun i => (σ i).subst τ) cs := by
  cases cs with
  | nil => rfl
  | cons c cs =>
    cases c with
    | mk cap op ts b => simp only [Clauses.subst,
        subst_subst_comp b (upSubst ts.length σ) (upSubst ts.length τ), upSubst_comp,
        subst_subst_clauses cs σ τ]
theorem subst_subst_bindings (bs : List Binding) (σ τ : Nat → Val) :
    Bindings.subst τ (Bindings.subst σ bs) = Bindings.subst (fun i => (σ i).subst τ) bs := by
  cases bs with
  | nil => rfl
  | cons b bs =>
    cases b with
    | mk ns c => simp only [Bindings.subst, subst_subst_comp c σ τ, subst_subst_bindings bs σ τ]
end

def AbortStable (σ : Nat → Val) : Prop := ∀ i l, (σ i).labelAbort l = σ i

theorem AbortStable.upSubst (h : AbortStable σ) (n : Nat) : AbortStable (upSubst n σ) := by
  intro i l
  by_cases hi : i < n
  · change (Lumo.Soundness.Effects.upSubst n σ i).labelAbort l = _
    simp [Lumo.Soundness.Effects.upSubst, hi, Val.labelAbort]
  · change (Lumo.Soundness.Effects.upSubst n σ i).labelAbort l = _
    simp only [Lumo.Soundness.Effects.upSubst, hi, ↓reduceIte, ← rename_label_val]
    exact congrArg (Val.rename (n + ·)) (h (i - n) l)

mutual
theorem subst_label_val (v : Val) (σ : Nat → Val) (h : AbortStable σ) (l : Nat) :
    (v.labelAbort l).subst σ = (v.subst σ).labelAbort l := by
  cases v with
  | var i => exact (h i l).symm
  | pure v => rfl
  | cap k a cap => rfl
  | tuple vs => exact congrArg Val.tuple (subst_label_vals vs σ h l)
  | thunk c => exact congrArg Val.thunk (subst_label_comp c σ h l)
theorem subst_label_vals (vs : List Val) (σ : Nat → Val) (h : AbortStable σ) (l : Nat) :
    Vals.subst σ (Vals.labelAbort l vs) = Vals.labelAbort l (Vals.subst σ vs) := by
  cases vs with
  | nil => rfl
  | cons v vs => simp only [Vals.subst, Vals.labelAbort, subst_label_val v σ h l, subst_label_vals vs σ h l]
theorem subst_label_comp (c : Comp) (σ : Nat → Val) (h : AbortStable σ) (l : Nat) :
    (c.labelAbort l).subst σ = (c.subst σ).labelAbort l := by
  cases c with
  | pure c => rfl
  | ret v => exact congrArg Comp.ret (subst_label_val v σ h l)
  | letE c b => simp only [Comp.subst, Comp.labelAbort, subst_label_comp c σ h l,
      subst_label_comp b (upSubst 1 σ) (h.upSubst 1) l]
  | force v => exact congrArg Comp.force (subst_label_val v σ h l)
  | fn es ts b => simp only [Comp.subst, Comp.labelAbort,
      subst_label_comp b (upSubst ts.length σ) (h.upSubst ts.length) l]
  | app c vs => simp only [Comp.subst, Comp.labelAbort, subst_label_comp c σ h l, subst_label_vals vs σ h l]
  | handler r cs => rfl
  | withE bs b => simp only [Comp.subst, Comp.labelAbort, names_label,
      subst_label_bindings bs σ h l,
      subst_label_comp b (upSubst (Bindings.names bs).length σ) (h.upSubst _) l]
  | perform c op vs => simp only [Comp.subst, Comp.labelAbort, subst_label_val c σ h l, subst_label_vals vs σ h l]
  | abort v => exact congrArg (Comp.abortAt l) (subst_label_val v σ h l)
  | abortAt k v => exact congrArg (Comp.abortAt k) (subst_label_val v σ h l)
  | frame k cs b => simp only [Comp.subst, Comp.labelAbort, subst_label_clauses cs σ h l, subst_label_comp b σ h l]
theorem subst_label_clauses (cs : List Clause) (σ : Nat → Val) (h : AbortStable σ) (l : Nat) :
    Clauses.subst σ (Clauses.labelAbort l cs) = Clauses.labelAbort l (Clauses.subst σ cs) := by
  cases cs with
  | nil => rfl
  | cons c cs =>
    cases c with
    | mk cap op ts b => simp only [Clauses.subst, Clauses.labelAbort,
        subst_label_comp b (upSubst ts.length σ) (h.upSubst _) l, subst_label_clauses cs σ h l]
theorem subst_label_bindings (bs : List Binding) (σ : Nat → Val) (h : AbortStable σ) (l : Nat) :
    Bindings.subst σ (Bindings.labelAbort l bs) = Bindings.labelAbort l (Bindings.subst σ bs) := by
  cases bs with
  | nil => rfl
  | cons b bs =>
    cases b with
    | mk ns c => simp only [Bindings.subst, Bindings.labelAbort, subst_label_comp c σ h l, subst_label_bindings bs σ h l]
end

theorem Included.append {xs ys xs' ys' : List α}
    (hx : Included xs xs') (hy : Included ys ys') : Included (xs ++ ys) (xs' ++ ys') := by
  intro x hm
  rcases List.mem_append.mp hm with hm | hm
  · exact List.mem_append_left _ (hx x hm)
  · exact List.mem_append_right _ (hy x hm)

mutual
theorem labels_subst_val (v : Val) (σ : Nat → Val) : Included v.labels (v.subst σ).labels := by
  cases v with
  | var i => intro k hk; cases hk
  | pure v => exact Included.refl _
  | cap l a cap => exact Included.refl _
  | tuple vs => exact labels_subst_vals vs σ
  | thunk c => exact labels_subst_comp c σ
theorem labels_subst_vals (vs : List Val) (σ : Nat → Val) :
    Included (Vals.labels vs) (Vals.labels (Vals.subst σ vs)) := by
  cases vs with
  | nil => exact Included.refl _
  | cons v vs => exact (labels_subst_val v σ).append (labels_subst_vals vs σ)
theorem labels_subst_comp (c : Comp) (σ : Nat → Val) : Included c.labels (c.subst σ).labels := by
  cases c with
  | pure c => exact Included.refl _
  | ret v => exact labels_subst_val v σ
  | letE c b => exact (labels_subst_comp c σ).append (labels_subst_comp b (upSubst 1 σ))
  | force v => exact labels_subst_val v σ
  | fn es ts b => exact (Included.refl _).append (labels_subst_comp b (upSubst ts.length σ))
  | app c vs => exact (labels_subst_comp c σ).append (labels_subst_vals vs σ)
  | handler r cs => exact (Included.refl _).append (labels_subst_clauses cs σ)
  | withE bs b => exact (labels_subst_bindings bs σ).append (labels_subst_comp b (upSubst (Bindings.names bs).length σ))
  | perform c op vs => exact (labels_subst_val c σ).append (labels_subst_vals vs σ)
  | abort v => exact labels_subst_val v σ
  | abortAt k v => exact (labels_subst_val v σ).cons
  | frame k cs b => exact ((labels_subst_clauses cs σ).append (labels_subst_comp b σ)).cons
theorem labels_subst_clauses (cs : List Clause) (σ : Nat → Val) :
    Included (Clauses.labels cs) (Clauses.labels (Clauses.subst σ cs)) := by
  cases cs with
  | nil => exact Included.refl _
  | cons c cs =>
    cases c with
    | mk cap op ts b => exact ((Included.refl _).append
        (labels_subst_comp b (upSubst ts.length σ))).append (labels_subst_clauses cs σ)
theorem labels_subst_bindings (bs : List Binding) (σ : Nat → Val) :
    Included (Bindings.labels bs) (Bindings.labels (Bindings.subst σ bs)) := by
  cases bs with
  | nil => exact Included.refl _
  | cons b bs =>
    cases b with
    | mk ns c => exact (labels_subst_comp c σ).append (labels_subst_bindings bs σ)
end

def SubstClosedValues (vs : List Val) : Prop := ∀ v ∈ vs, ∀ σ, v.subst σ = v

theorem capValues_substClosed (l : Nat) (ns : List (String × String)) :
    SubstClosedValues (capValues l ns) := by
  intro v hv σ
  obtain ⟨⟨a, cap⟩, hm, rfl⟩ := List.mem_map.mp hv
  rfl

theorem subst_instantiate (b : Comp) (vs : List Val) (hc : SubstClosedValues vs) (σ : Nat → Val) :
    (instantiate b vs).subst σ = instantiate (b.subst (upSubst vs.length σ)) vs := by
  simp only [instantiate, subst_subst_comp]
  congr 1
  funext i
  by_cases hi : i < vs.length
  · simp only [upSubst, hi, ↓reduceIte, List.getElem?_eq_getElem hi, Option.getD_some, Val.subst]
    exact hc _ (List.getElem_mem hi) σ
  · simp only [List.getElem?_eq_none (Nat.le_of_not_lt hi), Option.getD_none, Val.subst,
      upSubst, hi, ↓reduceIte, subst_rename_val]
    have he : (fun j => (vs[vs.length + j]?).getD (.var (vs.length + j - vs.length))) = Val.var := by
      funext j
      simp
    rw [he, subst_identity_val]

def Clause.subst (σ : Nat → Val) : Clause → Clause
  | .mk cap op ts b => .mk cap op ts (b.subst (upSubst ts.length σ))

theorem clauses_subst_map (cs : List Clause) (σ : Nat → Val) :
    Clauses.subst σ cs = cs.map (Clause.subst σ) := by
  induction cs with
  | nil => rfl
  | cons c cs ih => cases c; simp only [Clauses.subst, Clause.subst, List.map_cons, ih]

def SubstTy (sig : Signature) (A : AbortEnv) (Γ Γ' : List VTy) (σ : Nat → Val) : Prop :=
  ∀ s B, Included A B → ∀ i t, Γ[i]? = some t → VWF s t → ValTy sig s B Γ' (σ i) t

theorem SubstTy.extend (h : SubstTy sig A Γ Γ' σ) (ha : Included A B) :
    SubstTy sig B Γ Γ' σ := by
  intro s C hb i t hi hw
  exact h s C (ha.trans hb) i t hi hw

theorem SubstTy.lift (h : SubstTy sig A Γ Γ' σ) (front : List VTy) :
    SubstTy sig A (front ++ Γ) (front ++ Γ') (upSubst front.length σ) := by
  intro s B hb i t hi hw
  unfold upSubst
  split
  · exact .var (by simpa only [List.getElem?_append_left (by assumption)] using hi) hw
  · rename_i hn
    rw [List.getElem?_append_right (by omega)] at hi
    exact rename_val (h s B hb _ _ hi hw) _ (fun _ _ => Core.shift_lookup front Γ')

macro "subst_typed" rec:ident sg:ident hh:ident rr:ident hv:ident hs:ident : tactic => `(tactic| (
  refine $rec
    (motive_1 := fun s A Γ v t _ => ∀ Γ' σ, SubstTy $sg A Γ Γ' σ → AbortStable σ → ValTy $sg s A Γ' (v.subst σ) t)
    (motive_2 := fun s A Γ vs ts _ => ∀ Γ' σ, SubstTy $sg A Γ Γ' σ → AbortStable σ → ValsTy $sg s A Γ' (Vals.subst σ vs) ts)
    (motive_3 := fun s A Γ es c r _ => ∀ Γ' σ, SubstTy $sg A Γ Γ' σ → AbortStable σ → CompTy $sg s A Γ' es (c.subst σ) r)
    (motive_4 := fun s A Γ es r cs caps _ => ∀ Γ' σ, SubstTy $sg A Γ Γ' σ → AbortStable σ → ClausesTy $sg s A Γ' es r (Clauses.subst σ cs) caps)
    (motive_5 := fun s A Γ es r bs _ => ∀ Γ' σ, SubstTy $sg A Γ Γ' σ → AbortStable σ → BlockHandlersIndependent $sg s A Γ' es r (Bindings.subst σ bs))
    (motive_6 := fun s A Γ es l r cs ns _ => ∀ Γ' σ, SubstTy $sg A Γ Γ' σ → AbortStable σ → FrameClausesTy $sg s A Γ' es l r (Clauses.subst σ cs) ns)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ $hh _ $rr $hv $hs
  · intro Γ i t s A hi hw Γ' σ hv hs
    exact hv s A (Included.refl _) i t hi hw
  · intros; apply ValTy.pure; assumption
  · intros; apply ValTy.cap; assumption
  · intro s A Γ vs ts hv ih Γ' σ hvsub hstable
    exact .tuple (ih Γ' σ hvsub hstable)
  · intro captures s r A Γ c hc hw hb ih Γ' σ hvsub hstable
    exact .thunk hc hw (ih Γ' σ hvsub hstable)
  · intros; exact .nil
  · intro s A Γ v t vs ts hv hvs ihv ihvs Γ' σ hvsub hstable
    exact .cons (ihv Γ' σ hvsub hstable) (ihvs Γ' σ hvsub hstable)
  · intros; apply CompTy.pure; assumption
  · intro s A Γ v t es hv ih Γ' σ hvsub hstable
    exact .ret (ih Γ' σ hvsub hstable)
  · intro s A Γ es c t b r hc hb ihc ihb Γ' σ hvsub hstable
    exact .letE (ihc Γ' σ hvsub hstable) (ihb (t :: Γ') (upSubst 1 σ) (hvsub.lift [t]) (hstable.upSubst 1))
  · intro s A Γ v captures r es hv he ih Γ' σ hvsub hstable
    exact .force (ih Γ' σ hvsub hstable) he
  · intro s fs ts r A Γ b es hw hb ih Γ' σ hvsub hstable
    exact .fn hw (ih (ts ++ Γ') (upSubst ts.length σ) (hvsub.lift ts) (hstable.upSubst ts.length))
  · intro s A Γ es f fs ts r vs hf he hv ihf ihv Γ' σ hvsub hstable
    exact .app (ihf Γ' σ hvsub hstable) he (ihv Γ' σ hvsub hstable)
  · intro s r A Γ es cs caps hw hn hc ih Γ' σ hvsub hstable
    exact .handler hw hn (ih Γ' σ hvsub hstable)
  · intro s r bs A Γ es b hw hn hh hb ihh ihb Γ' σ hvsub hstable
    simp only [Comp.subst]
    refine .withE hw (by simpa only [names_subst] using hn) (ihh Γ' σ hvsub hstable) ?_
    intro l hf hscope
    have hf' : Fresh l (.withE bs b) := fun hm => hf (labels_subst_comp (.withE bs b) σ l hm)
    have hi := ihb l hf' hscope Γ' σ hvsub hstable
    rw [subst_instantiate b (capValues l (Bindings.names bs))
      (capValues_substClosed l (Bindings.names bs)) σ] at hi
    simpa only [names_subst, capValues, List.length_map] using hi
  · intro l r A s Γ v es t ha hm hv hw ih Γ' σ hvsub hstable
    exact .abortAt ha hm (ih Γ' σ hvsub hstable) hw
  · intro s A Γ c ref es op o vs hv he ho hvs hw ihv ihvs Γ' σ hvsub hstable
    exact .perform (ihv Γ' σ hvsub hstable) he ho (ihvs Γ' σ hvsub hstable) hw
  · intro s l r ns A Γ es cs b hf hw hn hc hb ihc ihb Γ' σ hvsub hstable
    exact .frame hf hw hn (ihc Γ' σ hvsub hstable) (ihb Γ' σ (hvsub.extend (by intro x hx; exact .tail _ hx)) hstable)
  · intro s A Γ es c r t hc hs hw ih Γ' σ hvsub hstable
    exact .sub (ih Γ' σ hvsub hstable) hs hw
  · intro s A Γ es c r fs hc hs ih Γ' σ hvsub hstable
    exact .effects (ih Γ' σ hvsub hstable) hs
  · intro caps cs s r A Γ es declared sound complete bodies ih Γ' σ hvsub hstable
    refine .intro declared ?_ ?_ ?_
    · intro cap op ts b hm
      obtain ⟨cl, hold, he⟩ := List.mem_map.mp ((clauses_subst_map cs σ) ▸ hm)
      cases cl with
      | mk cap' op' ts' b' =>
        cases he
        exact sound _ _ _ b' hold
    · intro cap hc op o ho
      obtain ⟨b, hb⟩ := complete cap hc op o ho
      exact ⟨b.subst (upSubst o.params.length σ),
        (clauses_subst_map cs σ).symm ▸ List.mem_map.mpr ⟨_, hb, rfl⟩⟩
    · intro cap op o b hc ho hm l hf
      obtain ⟨cl, hold, he⟩ := List.mem_map.mp ((clauses_subst_map cs σ) ▸ hm)
      cases cl with
      | mk cap' op' ts' b' =>
        cases he
        simpa only [subst_label_comp _ _ (hstable.upSubst o.params.length) l] using ih cap op o b' hc ho hold l hf
          (o.params ++ Γ') (upSubst o.params.length σ)
          ((hvsub.extend (by intro x hx; exact .tail _ hx)).lift o.params) (hstable.upSubst o.params.length)
  · intros; exact .nil
  · intro s A Γ es h r bs ns hh hb ihh ihb Γ' σ hvsub hstable
    exact .cons (ihh Γ' σ hvsub hstable) (ihb Γ' σ hvsub hstable)
  · intro ns cs l s r A Γ es complete sound bodies ih Γ' σ hvsub hstable
    refine .intro ?_ ?_ ?_
    · intro a cap hn op o ho
      obtain ⟨b, hb⟩ := complete a cap hn op o ho
      exact ⟨b.subst (upSubst o.params.length σ),
        (clauses_subst_map cs σ).symm ▸ List.mem_map.mpr ⟨_, hb, rfl⟩⟩
    · intro a op ts b hm
      obtain ⟨cl, hold, he⟩ := List.mem_map.mp ((clauses_subst_map cs σ) ▸ hm)
      cases cl with
      | mk cap' op' ts' b' =>
        cases he
        exact sound _ _ _ b' hold
    · intro a cap op o b hn ho hm
      obtain ⟨cl, hold, he⟩ := List.mem_map.mp ((clauses_subst_map cs σ) ▸ hm)
      cases cl with
      | mk cap' op' ts' b' =>
        cases he
        exact ih a cap op o b' hn ho hold (o.params ++ Γ') (upSubst o.params.length σ)
          ((hvsub.extend (by intro x hx; exact .tail _ hx)).lift o.params) (hstable.upSubst o.params.length)
))


theorem subst_val (h : ValTy sig s A Γ v t) (σ : Nat → Val)
    (hv : SubstTy sig A Γ Γ' σ) (hs : AbortStable σ) :
    ValTy sig s A Γ' (v.subst σ) t := by
  subst_typed ValTy.rec sig h σ hv hs

theorem subst_comp (h : CompTy sig s A Γ es c r) (σ : Nat → Val)
    (hv : SubstTy sig A Γ Γ' σ) (hs : AbortStable σ) :
    CompTy sig s A Γ' es (c.subst σ) r := by
  subst_typed CompTy.rec sig h σ hv hs

theorem vals_lookup (h : ValsTy sig s A Γ vs ts) {i : Nat} (hi : ts[i]? = some t) :
    ∃ v, vs[i]? = some v ∧ ValTy sig s A Γ v t := by
  refine ValsTy.rec
    (motive_1 := fun _ _ _ _ _ _ => True)
    (motive_2 := fun s A Γ vs ts _ => ∀ i t, ts[i]? = some t →
      ∃ v, vs[i]? = some v ∧ ValTy sig s A Γ v t)
    (motive_3 := fun _ _ _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h i t hi
  all_goals try (intros; trivial)
  · intro s A Γ v t vs ts hv hvs ihv ihvs i u hi
    cases i with
    | zero => simp only [List.getElem?_cons_zero, Option.some.injEq] at hi
              subst u; exact ⟨v, rfl, hv⟩
    | succ i => exact ihvs i u hi

theorem instantiate_typed (h : CompTy sig s A (ts ++ Γ) es b r)
    (hv : ValsTy sig s A Γ vs ts) : CompTy sig s A Γ es (instantiate b vs) r := by
  apply subst_comp h
  · intro s' B hab i t hi hw
    by_cases hn : i < ts.length
    · have hit : ts[i]? = some t := by
        simpa only [List.getElem?_append_left hn] using hi
      obtain ⟨v, hiv, hvt⟩ := vals_lookup hv hit
      simp only [hiv, Option.getD_some]
      exact abort_weaken_val (scope_transport_val hvt s' hw) B hab
    · have hlen := vals_length hv
      have hin : vs[i]? = none := List.getElem?_eq_none (by omega)
      simp only [hin, Option.getD_none]
      apply ValTy.var _ hw
      rw [List.getElem?_append_right (Nat.le_of_not_lt hn)] at hi
      simpa only [hlen] using hi
  · intro i l
    change (vs[i]?.getD (.var (i - vs.length))).labelAbort l = _
    cases hi : vs[i]? with
    | none => simp only [hi, Option.getD_none, Val.labelAbort]
    | some v =>
      have hlen := vals_length hv
      have hit : ∃ t, ts[i]? = some t := by
        have hb : i < ts.length := by
          have := (List.getElem?_eq_some_iff.mp hi).1
          omega
        exact ⟨ts[i], List.getElem?_eq_getElem hb⟩
      obtain ⟨t, ht⟩ := hit
      obtain ⟨v', hv', hvt⟩ := vals_lookup hv ht
      have he : v' = v := (Option.some.inj (hi.symm.trans hv')).symm
      subst v'
      simp only [hi, Option.getD_some]
      exact noRawAbort_label_val v (typed_noRawAbort_val hvt) l

def CapRef.relabel (f : Nat → Nat) : CapRef → CapRef
  | .parameter i cap => .parameter i cap
  | .local l a cap => .local (f l) a cap

def Resource.relabel (f : Nat → Nat) : Resource → Resource
  | .capability c => .capability (c.relabel f)
  | .abort l => .abort (f l)

def Scope.relabel (f : Nat → Nat) (s : Scope) : Scope := s.map (Resource.relabel f)
def EffectSet.relabel (f : Nat → Nat) (es : EffectSet) : EffectSet := es.map (CapRef.relabel f)

mutual
def VTy.relabel (f : Nat → Nat) : VTy → VTy
  | .pure t => .pure t
  | .cap c => .cap (c.relabel f)
  | .tuple ts => .tuple (VTys.relabel f ts)
  | .thunk captures r => .thunk (Scope.relabel f captures) (r.relabel f)
def VTys.relabel (f : Nat → Nat) : List VTy → List VTy
  | [] => []
  | t :: ts => t.relabel f :: VTys.relabel f ts
def CTy.relabel (f : Nat → Nat) : CTy → CTy
  | .ret t => .ret (t.relabel f)
  | .fn es ts r => .fn (EffectSet.relabel f es) (VTys.relabel f ts) (r.relabel f)
  | .handler r caps => .handler (r.relabel f) caps
end

def AbortEnv.relabel (f : Nat → Nat) (A : AbortEnv) : AbortEnv :=
  A.map fun (l, t) => (f l, t.relabel f)

mutual
def Val.relabel (f : Nat → Nat) : Val → Val
  | .var i => .var i
  | .pure v => .pure v
  | .cap l a cap => .cap (f l) a cap
  | .tuple vs => .tuple (Vals.relabel f vs)
  | .thunk c => .thunk (c.relabel f)
def Vals.relabel (f : Nat → Nat) : List Val → List Val
  | [] => []
  | v :: vs => v.relabel f :: Vals.relabel f vs
def Comp.relabel (f : Nat → Nat) : Comp → Comp
  | .pure c => .pure c
  | .ret v => .ret (v.relabel f)
  | .letE c b => .letE (c.relabel f) (b.relabel f)
  | .force v => .force (v.relabel f)
  | .fn es ts b => .fn (EffectSet.relabel f es) (VTys.relabel f ts) (b.relabel f)
  | .app c vs => .app (c.relabel f) (Vals.relabel f vs)
  | .handler r cs => .handler (r.relabel f) (Clauses.relabel f cs)
  | .withE bs b => .withE (Bindings.relabel f bs) (b.relabel f)
  | .perform c op vs => .perform (c.relabel f) op (Vals.relabel f vs)
  | .abort v => .abort (v.relabel f)
  | .abortAt l v => .abortAt (f l) (v.relabel f)
  | .frame l cs b => .frame (f l) (Clauses.relabel f cs) (b.relabel f)
def Clauses.relabel (f : Nat → Nat) : List Clause → List Clause
  | [] => []
  | .mk cap op ts b :: cs => .mk cap op (VTys.relabel f ts) (b.relabel f) :: Clauses.relabel f cs
def Bindings.relabel (f : Nat → Nat) : List Binding → List Binding
  | [] => []
  | .mk ns h :: bs => .mk ns (h.relabel f) :: Bindings.relabel f bs
end

theorem vtys_relabel_map (ts : List VTy) (f : Nat → Nat) :
    VTys.relabel f ts = ts.map (VTy.relabel f) := by
  induction ts with
  | nil => rfl
  | cons t ts ih => simp only [VTys.relabel, List.map_cons, ih]

theorem vals_relabel_map (vs : List Val) (f : Nat → Nat) :
    Vals.relabel f vs = vs.map (Val.relabel f) := by
  induction vs with
  | nil => rfl
  | cons v vs ih => simp only [Vals.relabel, List.map_cons, ih]

theorem names_relabel (bs : List Binding) (f : Nat → Nat) :
    Bindings.names (Bindings.relabel f bs) = Bindings.names bs := by
  induction bs with
  | nil => rfl
  | cons b bs ih => cases b; simp only [Bindings.relabel, Bindings.names, Binding.names, ih]

theorem capRef_labels_relabel (c : CapRef) (f : Nat → Nat) :
    (c.relabel f).labels = c.labels.map f := by cases c <;> rfl

theorem resource_labels_relabel (r : Resource) (f : Nat → Nat) :
    (r.relabel f).labels = r.labels.map f := by
  cases r with
  | capability c => exact capRef_labels_relabel c f
  | abort l => rfl

theorem scope_labels_relabel (s : Scope) (f : Nat → Nat) :
    (Scope.relabel f s).labels = s.labels.map f := by
  simp only [Scope.relabel, Scope.labels, List.flatMap_map, List.map_flatMap]
  congr 1
  funext r
  exact resource_labels_relabel r f

mutual
theorem vty_labels_relabel (t : VTy) (f : Nat → Nat) :
    (t.relabel f).labels = t.labels.map f := by
  cases t with
  | pure t => rfl
  | cap c => exact capRef_labels_relabel c f
  | tuple ts => exact vtys_labels_relabel ts f
  | thunk s r => simp only [VTy.relabel, VTy.labels, scope_labels_relabel,
      cty_labels_relabel r f, List.map_append]
theorem vtys_labels_relabel (ts : List VTy) (f : Nat → Nat) :
    VTys.labels (VTys.relabel f ts) = (VTys.labels ts).map f := by
  cases ts with
  | nil => rfl
  | cons t ts => simp only [VTys.relabel, VTys.labels, vty_labels_relabel t f,
      vtys_labels_relabel ts f, List.map_append]
theorem cty_labels_relabel (r : CTy) (f : Nat → Nat) :
    (r.relabel f).labels = r.labels.map f := by
  cases r with
  | ret t => exact vty_labels_relabel t f
  | handler t caps => exact vty_labels_relabel t f
  | fn es ts r =>
    simp only [CTy.relabel, CTy.labels, EffectSet.relabel, List.flatMap_map,
      List.map_flatMap, vtys_labels_relabel ts f, cty_labels_relabel r f, List.map_append]
    congr 2
    apply congrArg (fun g => es.flatMap g)
    funext c
    exact capRef_labels_relabel c f
end

theorem effects_labels_relabel (es : EffectSet) (f : Nat → Nat) :
    (EffectSet.relabel f es).flatMap CapRef.labels = (es.flatMap CapRef.labels).map f := by
  simp only [EffectSet.relabel, List.flatMap_map, List.map_flatMap]
  apply congrArg (fun g => es.flatMap g)
  funext c
  exact capRef_labels_relabel c f

mutual
theorem labels_relabel_val (v : Val) (f : Nat → Nat) :
    (v.relabel f).labels = v.labels.map f := by
  cases v with
  | var i => rfl
  | pure v => rfl
  | cap l a cap => rfl
  | tuple vs => exact labels_relabel_vals vs f
  | thunk c => exact labels_relabel_comp c f
theorem labels_relabel_vals (vs : List Val) (f : Nat → Nat) :
    Vals.labels (Vals.relabel f vs) = (Vals.labels vs).map f := by
  cases vs with
  | nil => rfl
  | cons v vs => simp only [Vals.relabel, Vals.labels, labels_relabel_val v f,
      labels_relabel_vals vs f, List.map_append]
theorem labels_relabel_comp (c : Comp) (f : Nat → Nat) :
    (c.relabel f).labels = c.labels.map f := by
  cases c with
  | pure c => rfl
  | ret v => exact labels_relabel_val v f
  | letE c b => simp only [Comp.relabel, Comp.labels, labels_relabel_comp c f,
      labels_relabel_comp b f, List.map_append]
  | force v => exact labels_relabel_val v f
  | fn es ts b => simp only [Comp.relabel, Comp.labels, effects_labels_relabel,
      vtys_labels_relabel, labels_relabel_comp b f, List.map_append]
  | app c vs => simp only [Comp.relabel, Comp.labels, labels_relabel_comp c f,
      labels_relabel_vals vs f, List.map_append]
  | handler r cs => simp only [Comp.relabel, Comp.labels, vty_labels_relabel,
      labels_relabel_clauses cs f, List.map_append]
  | withE bs b => simp only [Comp.relabel, Comp.labels, labels_relabel_bindings bs f,
      labels_relabel_comp b f, List.map_append]
  | perform c op vs => simp only [Comp.relabel, Comp.labels, labels_relabel_val c f,
      labels_relabel_vals vs f, List.map_append]
  | abort v => exact labels_relabel_val v f
  | abortAt l v => simp only [Comp.relabel, Comp.labels, labels_relabel_val v f, List.map_cons]
  | frame l cs b => simp only [Comp.relabel, Comp.labels, labels_relabel_clauses cs f,
      labels_relabel_comp b f, List.map_cons, List.map_append]
theorem labels_relabel_clauses (cs : List Clause) (f : Nat → Nat) :
    Clauses.labels (Clauses.relabel f cs) = (Clauses.labels cs).map f := by
  cases cs with
  | nil => rfl
  | cons cl cs =>
    cases cl with
    | mk cap op ts b => simp only [Clauses.relabel, Clauses.labels, vtys_labels_relabel,
        labels_relabel_comp b f, labels_relabel_clauses cs f, List.map_append]
theorem labels_relabel_bindings (bs : List Binding) (f : Nat → Nat) :
    Bindings.labels (Bindings.relabel f bs) = (Bindings.labels bs).map f := by
  cases bs with
  | nil => rfl
  | cons bd bs =>
    cases bd with
    | mk ns h => simp only [Bindings.relabel, Bindings.labels, labels_relabel_comp h f,
        labels_relabel_bindings bs f, List.map_append]
end

mutual
theorem relabel_rename_val (v : Val) (ρ f : Nat → Nat) :
    (v.rename ρ).relabel f = (v.relabel f).rename ρ := by
  cases v with
  | var i => rfl
  | pure v => rfl
  | cap l a cap => rfl
  | tuple vs => exact congrArg Val.tuple (relabel_rename_vals vs ρ f)
  | thunk c => exact congrArg Val.thunk (relabel_rename_comp c ρ f)
theorem relabel_rename_vals (vs : List Val) (ρ f : Nat → Nat) :
    Vals.relabel f (Vals.rename ρ vs) = Vals.rename ρ (Vals.relabel f vs) := by
  cases vs with
  | nil => rfl
  | cons v vs => simp only [Vals.relabel, Vals.rename, relabel_rename_val v ρ f, relabel_rename_vals vs ρ f]
theorem relabel_rename_comp (c : Comp) (ρ f : Nat → Nat) :
    (c.rename ρ).relabel f = (c.relabel f).rename ρ := by
  cases c with
  | pure c => rfl
  | ret v => exact congrArg Comp.ret (relabel_rename_val v ρ f)
  | letE c b => simp only [Comp.relabel, Comp.rename, relabel_rename_comp c ρ f,
      relabel_rename_comp b (Core.upRen 1 ρ) f]
  | force v => exact congrArg Comp.force (relabel_rename_val v ρ f)
  | fn es ts b => simp only [Comp.relabel, Comp.rename, relabel_rename_comp b (Core.upRen ts.length ρ) f,
      vtys_relabel_map, List.length_map]
  | app c vs => simp only [Comp.relabel, Comp.rename, relabel_rename_comp c ρ f, relabel_rename_vals vs ρ f]
  | handler r cs => simp only [Comp.relabel, Comp.rename, relabel_rename_clauses cs ρ f]
  | withE bs b => simp only [Comp.relabel, Comp.rename, relabel_rename_bindings bs ρ f,
      relabel_rename_comp b (Core.upRen (Bindings.names bs).length ρ) f, names_relabel, names_rename]
  | perform c op vs => simp only [Comp.relabel, Comp.rename, relabel_rename_val c ρ f, relabel_rename_vals vs ρ f]
  | abort v => exact congrArg Comp.abort (relabel_rename_val v ρ f)
  | abortAt l v => exact congrArg (Comp.abortAt (f l)) (relabel_rename_val v ρ f)
  | frame l cs b => simp only [Comp.relabel, Comp.rename, relabel_rename_clauses cs ρ f, relabel_rename_comp b ρ f]
theorem relabel_rename_clauses (cs : List Clause) (ρ f : Nat → Nat) :
    Clauses.relabel f (Clauses.rename ρ cs) = Clauses.rename ρ (Clauses.relabel f cs) := by
  cases cs with
  | nil => rfl
  | cons cl cs =>
    cases cl with
    | mk cap op ts b => simp only [Clauses.relabel, Clauses.rename, relabel_rename_comp b (Core.upRen ts.length ρ) f,
        relabel_rename_clauses cs ρ f, vtys_relabel_map, List.length_map]
theorem relabel_rename_bindings (bs : List Binding) (ρ f : Nat → Nat) :
    Bindings.relabel f (Bindings.rename ρ bs) = Bindings.rename ρ (Bindings.relabel f bs) := by
  cases bs with
  | nil => rfl
  | cons bd bs =>
    cases bd with
    | mk ns h => simp only [Bindings.relabel, Bindings.rename, relabel_rename_comp h ρ f, relabel_rename_bindings bs ρ f]
end

theorem relabel_upSubst (n : Nat) (σ : Nat → Val) (f : Nat → Nat) :
    (fun i => (upSubst n σ i).relabel f) = upSubst n (fun i => (σ i).relabel f) := by
  funext i
  by_cases hi : i < n
  · simp only [upSubst, hi, ↓reduceIte, Val.relabel]
  · simp only [upSubst, hi, ↓reduceIte, relabel_rename_val]

mutual
theorem relabel_subst_val (v : Val) (σ : Nat → Val) (f : Nat → Nat) :
    (v.subst σ).relabel f = (v.relabel f).subst (fun i => (σ i).relabel f) := by
  cases v with
  | var i => rfl
  | pure v => rfl
  | cap l a cap => rfl
  | tuple vs => exact congrArg Val.tuple (relabel_subst_vals vs σ f)
  | thunk c => exact congrArg Val.thunk (relabel_subst_comp c σ f)
theorem relabel_subst_vals (vs : List Val) (σ : Nat → Val) (f : Nat → Nat) :
    Vals.relabel f (Vals.subst σ vs) = Vals.subst (fun i => (σ i).relabel f) (Vals.relabel f vs) := by
  cases vs with
  | nil => rfl
  | cons v vs => simp only [Vals.relabel, Vals.subst, relabel_subst_val v σ f, relabel_subst_vals vs σ f]
theorem relabel_subst_comp (c : Comp) (σ : Nat → Val) (f : Nat → Nat) :
    (c.subst σ).relabel f = (c.relabel f).subst (fun i => (σ i).relabel f) := by
  cases c with
  | pure c => rfl
  | ret v => exact congrArg Comp.ret (relabel_subst_val v σ f)
  | letE c b => simp only [Comp.relabel, Comp.subst, relabel_subst_comp c σ f,
      relabel_subst_comp b (upSubst 1 σ) f, relabel_upSubst, vtys_relabel_map, List.length_map, names_relabel]
  | force v => exact congrArg Comp.force (relabel_subst_val v σ f)
  | fn es ts b => simp only [Comp.relabel, Comp.subst,
      relabel_subst_comp b (upSubst ts.length σ) f, relabel_upSubst, vtys_relabel_map, List.length_map, names_relabel]
  | app c vs => simp only [Comp.relabel, Comp.subst, relabel_subst_comp c σ f, relabel_subst_vals vs σ f]
  | handler r cs => simp only [Comp.relabel, Comp.subst, relabel_subst_clauses cs σ f]
  | withE bs b => simp only [Comp.relabel, Comp.subst, names_subst, relabel_subst_bindings bs σ f,
      relabel_subst_comp b (upSubst (Bindings.names bs).length σ) f, relabel_upSubst, vtys_relabel_map, List.length_map, names_relabel]
  | perform c op vs => simp only [Comp.relabel, Comp.subst, relabel_subst_val c σ f, relabel_subst_vals vs σ f]
  | abort v => exact congrArg Comp.abort (relabel_subst_val v σ f)
  | abortAt l v => exact congrArg (Comp.abortAt (f l)) (relabel_subst_val v σ f)
  | frame l cs b => simp only [Comp.relabel, Comp.subst, relabel_subst_clauses cs σ f, relabel_subst_comp b σ f]
theorem relabel_subst_clauses (cs : List Clause) (σ : Nat → Val) (f : Nat → Nat) :
    Clauses.relabel f (Clauses.subst σ cs) = Clauses.subst (fun i => (σ i).relabel f) (Clauses.relabel f cs) := by
  cases cs with
  | nil => rfl
  | cons c cs =>
    cases c with
    | mk cap op ts b => simp only [Clauses.relabel, Clauses.subst,
        relabel_subst_comp b (upSubst ts.length σ) f,
        relabel_upSubst, relabel_subst_clauses cs σ f, vtys_relabel_map, List.length_map]
theorem relabel_subst_bindings (bs : List Binding) (σ : Nat → Val) (f : Nat → Nat) :
    Bindings.relabel f (Bindings.subst σ bs) = Bindings.subst (fun i => (σ i).relabel f) (Bindings.relabel f bs) := by
  cases bs with
  | nil => rfl
  | cons b bs =>
    cases b with
    | mk ns c => simp only [Bindings.relabel, Bindings.subst, relabel_subst_comp c σ f, relabel_subst_bindings bs σ f]
end
mutual
theorem relabel_label_val (v : Val) (l : Nat) (f : Nat → Nat) :
    (v.labelAbort l).relabel f = (v.relabel f).labelAbort (f l) := by
  cases v with
  | var i => rfl
  | pure v => rfl
  | cap k a cap => rfl
  | tuple vs => exact congrArg Val.tuple (relabel_label_vals vs l f)
  | thunk c => exact congrArg Val.thunk (relabel_label_comp c l f)
theorem relabel_label_vals (vs : List Val) (l : Nat) (f : Nat → Nat) :
    Vals.relabel f (Vals.labelAbort l vs) = Vals.labelAbort (f l) (Vals.relabel f vs) := by
  cases vs with
  | nil => rfl
  | cons v vs => simp only [Vals.relabel, Vals.labelAbort, relabel_label_val v l f, relabel_label_vals vs l f]
theorem relabel_label_comp (c : Comp) (l : Nat) (f : Nat → Nat) :
    (c.labelAbort l).relabel f = (c.relabel f).labelAbort (f l) := by
  cases c with
  | pure c => rfl
  | ret v => exact congrArg Comp.ret (relabel_label_val v l f)
  | letE c b => simp only [Comp.relabel, Comp.labelAbort, relabel_label_comp c l f,
      relabel_label_comp b l f]
  | force v => exact congrArg Comp.force (relabel_label_val v l f)
  | fn es ts b => simp only [Comp.relabel, Comp.labelAbort, relabel_label_comp b l f]
  | app c vs => simp only [Comp.relabel, Comp.labelAbort, relabel_label_comp c l f, relabel_label_vals vs l f]
  | handler r cs => rfl
  | withE bs b => simp only [Comp.relabel, Comp.labelAbort, names_label,
      relabel_label_bindings bs l f, relabel_label_comp b l f]
  | perform c op vs => simp only [Comp.relabel, Comp.labelAbort, relabel_label_val c l f, relabel_label_vals vs l f]
  | abort v => exact congrArg (Comp.abortAt (f l)) (relabel_label_val v l f)
  | abortAt k v => exact congrArg (Comp.abortAt (f k)) (relabel_label_val v l f)
  | frame k cs b => simp only [Comp.relabel, Comp.labelAbort, relabel_label_clauses cs l f, relabel_label_comp b l f]
theorem relabel_label_clauses (cs : List Clause) (l : Nat) (f : Nat → Nat) :
    Clauses.relabel f (Clauses.labelAbort l cs) = Clauses.labelAbort (f l) (Clauses.relabel f cs) := by
  cases cs with
  | nil => rfl
  | cons c cs =>
    cases c with
    | mk cap op ts b => simp only [Clauses.relabel, Clauses.labelAbort,
        relabel_label_comp b l f, relabel_label_clauses cs l f]
theorem relabel_label_bindings (bs : List Binding) (l : Nat) (f : Nat → Nat) :
    Bindings.relabel f (Bindings.labelAbort l bs) = Bindings.labelAbort (f l) (Bindings.relabel f bs) := by
  cases bs with
  | nil => rfl
  | cons b bs =>
    cases b with
    | mk ns c => simp only [Bindings.relabel, Bindings.labelAbort, relabel_label_comp c l f, relabel_label_bindings bs l f]
end

theorem relabel_instantiate (b : Comp) (vs : List Val) (f : Nat → Nat) :
    (instantiate b vs).relabel f = instantiate (b.relabel f) (Vals.relabel f vs) := by
  simp only [instantiate, relabel_subst_comp, vals_relabel_map, List.length_map]
  congr 1
  funext i
  cases hi : vs[i]? with
  | none => simp only [List.getElem?_map, hi, Option.map_none, Option.getD_none, Val.relabel]
  | some v => simp only [List.getElem?_map, hi, Option.map_some, Option.getD_some]

theorem relabel_capValues (l : Nat) (ns : List (String × String)) (f : Nat → Nat) :
    Vals.relabel f (capValues l ns) = capValues (f l) ns := by
  simp only [vals_relabel_map, capValues, List.map_map]
  rfl

def Fixes (f : Nat → Nat) (ls : List Nat) : Prop := ∀ l ∈ ls, f l = l

@[simp] theorem fixes_nil : Fixes f [] := by intro l hl; cases hl
@[simp] theorem fixes_append : Fixes f (xs ++ ys) ↔ Fixes f xs ∧ Fixes f ys := by
  simp only [Fixes, List.mem_append, or_imp, forall_and]
@[simp] theorem fixes_cons : Fixes f (l :: ls) ↔ f l = l ∧ Fixes f ls := by
  simp only [Fixes, List.mem_cons, forall_eq_or_imp]

theorem capRef_relabel_fixed (c : CapRef) (h : Fixes f c.labels) : c.relabel f = c := by
  cases c with
  | parameter i cap => rfl
  | «local» l a cap => simp only [CapRef.labels, fixes_cons] at h; simp only [CapRef.relabel, h.1]

theorem resource_relabel_fixed (r : Resource) (h : Fixes f r.labels) : r.relabel f = r := by
  cases r with
  | capability c => exact congrArg Resource.capability (capRef_relabel_fixed c h)
  | abort l => simp only [Resource.labels, fixes_cons] at h; simp only [Resource.relabel, h.1]

theorem list_map_fixed (g : α → α) (xs : List α) (h : ∀ x ∈ xs, g x = x) : xs.map g = xs := by
  induction xs with
  | nil => rfl
  | cons x xs ih => simp only [List.map_cons, h x (by simp), ih (fun y hy => h y (by simp [hy]))]

theorem scope_relabel_fixed (s : Scope) (h : Fixes f s.labels) : Scope.relabel f s = s := by
  apply list_map_fixed
  intro r hr
  exact resource_relabel_fixed r (fun l hl => h l (List.mem_flatMap.mpr ⟨r, hr, hl⟩))

theorem effects_relabel_fixed (es : EffectSet) (h : Fixes f (es.flatMap CapRef.labels)) :
    EffectSet.relabel f es = es := by
  apply list_map_fixed
  intro c hc
  exact capRef_relabel_fixed c (fun l hl => h l (List.mem_flatMap.mpr ⟨c, hc, hl⟩))

mutual
theorem vty_relabel_fixed (t : VTy) (h : Fixes f t.labels) : t.relabel f = t := by
  cases t with
  | pure t => rfl
  | cap c => exact congrArg VTy.cap (capRef_relabel_fixed c h)
  | tuple ts => exact congrArg VTy.tuple (vtys_relabel_fixed ts h)
  | thunk captures r =>
    have h' := fixes_append.mp h
    simp only [VTy.relabel, scope_relabel_fixed captures h'.1, cty_relabel_fixed r h'.2]
theorem vtys_relabel_fixed (ts : List VTy) (h : Fixes f (VTys.labels ts)) : VTys.relabel f ts = ts := by
  cases ts with
  | nil => rfl
  | cons t ts =>
    have h' := fixes_append.mp h
    simp only [VTys.relabel, vty_relabel_fixed t h'.1, vtys_relabel_fixed ts h'.2]
theorem cty_relabel_fixed (r : CTy) (h : Fixes f r.labels) : r.relabel f = r := by
  cases r with
  | ret t => exact congrArg CTy.ret (vty_relabel_fixed t h)
  | handler t caps => exact congrArg (fun t => CTy.handler t caps) (vty_relabel_fixed t h)
  | fn es ts r =>
    have h' := fixes_append.mp h
    have h'' := fixes_append.mp h'.1
    simp only [CTy.relabel, effects_relabel_fixed es h''.1, vtys_relabel_fixed ts h''.2,
      cty_relabel_fixed r h'.2]
end

mutual
theorem relabel_fixed_val (v : Val) (h : Fixes f v.labels) : v.relabel f = v := by
  cases v with
  | var i => rfl
  | pure v => rfl
  | cap l a cap =>
    have h' := (fixes_cons.mp h).1
    simp only [Val.relabel, h']
  | tuple vs => exact congrArg Val.tuple (relabel_fixed_vals vs h)
  | thunk c => exact congrArg Val.thunk (relabel_fixed_comp c h)
theorem relabel_fixed_vals (vs : List Val) (h : Fixes f (Vals.labels vs)) : Vals.relabel f vs = vs := by
  cases vs with
  | nil => rfl
  | cons v vs =>
    have h' := fixes_append.mp h
    simp only [Vals.relabel, relabel_fixed_val v h'.1, relabel_fixed_vals vs h'.2]
theorem relabel_fixed_comp (c : Comp) (h : Fixes f c.labels) : c.relabel f = c := by
  cases c with
  | pure c => rfl
  | ret v => exact congrArg Comp.ret (relabel_fixed_val v h)
  | letE c b =>
    have h' := fixes_append.mp h
    simp only [Comp.relabel, relabel_fixed_comp c h'.1, relabel_fixed_comp b h'.2]
  | force v => exact congrArg Comp.force (relabel_fixed_val v h)
  | fn es ts b =>
    have h' := fixes_append.mp h
    have h'' := fixes_append.mp h'.1
    simp only [Comp.relabel, effects_relabel_fixed es h''.1, vtys_relabel_fixed ts h''.2,
      relabel_fixed_comp b h'.2]
  | app c vs =>
    have h' := fixes_append.mp h
    simp only [Comp.relabel, relabel_fixed_comp c h'.1, relabel_fixed_vals vs h'.2]
  | handler r cs =>
    have h' := fixes_append.mp h
    simp only [Comp.relabel, vty_relabel_fixed r h'.1, relabel_fixed_clauses cs h'.2]
  | withE bs b =>
    have h' := fixes_append.mp h
    simp only [Comp.relabel, relabel_fixed_bindings bs h'.1, relabel_fixed_comp b h'.2]
  | perform c op vs =>
    have h' := fixes_append.mp h
    simp only [Comp.relabel, relabel_fixed_val c h'.1, relabel_fixed_vals vs h'.2]
  | abort v => exact congrArg Comp.abort (relabel_fixed_val v h)
  | abortAt l v =>
    have h' := fixes_cons.mp h
    simp only [Comp.relabel, h'.1, relabel_fixed_val v h'.2]
  | frame l cs b =>
    have h' := fixes_cons.mp h
    have h'' := fixes_append.mp h'.2
    simp only [Comp.relabel, h'.1, relabel_fixed_clauses cs h''.1, relabel_fixed_comp b h''.2]
theorem relabel_fixed_clauses (cs : List Clause) (h : Fixes f (Clauses.labels cs)) : Clauses.relabel f cs = cs := by
  cases cs with
  | nil => rfl
  | cons cl cs =>
    cases cl with
    | mk cap op ts b =>
      have h' := fixes_append.mp h
      have h'' := fixes_append.mp h'.1
      simp only [Clauses.relabel, vtys_relabel_fixed ts h''.1, relabel_fixed_comp b h''.2,
        relabel_fixed_clauses cs h'.2]
theorem relabel_fixed_bindings (bs : List Binding) (h : Fixes f (Bindings.labels bs)) : Bindings.relabel f bs = bs := by
  cases bs with
  | nil => rfl
  | cons bd bs =>
    cases bd with
    | mk ns hnd =>
      have h' := fixes_append.mp h
      simp only [Bindings.relabel, relabel_fixed_comp hnd h'.1, relabel_fixed_bindings bs h'.2]
end

theorem fixes_resource (h : Fixes f (Scope.labels s)) (hr : r ∈ s) : Fixes f r.labels := by
  intro l hl
  exact h l (List.mem_flatMap.mpr ⟨r, hr, hl⟩)

theorem fixes_scope_mono (h : Fixes f (Scope.labels s)) (hi : Included t s) : Fixes f (Scope.labels t) :=
  fun l hl => h l (scope_labels_mono hi l hl)

macro "wf_fixed" rec:ident hh:ident ff:ident hf:ident : tactic => `(tactic| (
  refine $rec
    (motive_1 := fun s t _ => ∀ f, Fixes f s.labels → t.relabel f = t)
    (motive_2 := fun s ts _ => ∀ f, Fixes f s.labels → VTys.relabel f ts = ts)
    (motive_3 := fun s r _ => ∀ f, Fixes f s.labels → r.relabel f = r)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ $hh $ff $hf
  · intros; rfl
  · intro s c hc f hf
    exact congrArg VTy.cap (capRef_relabel_fixed c (fixes_resource hf hc))
  · intro s ts ht ih f hf
    exact congrArg VTy.tuple (ih f hf)
  · intro captures s r hi hr ih f hf
    simp only [VTy.relabel, scope_relabel_fixed captures (fixes_scope_mono hf hi),
      ih f (fixes_scope_mono hf hi)]
  · intros; rfl
  · intro s t ts ht hts iht ihts f hf
    simp only [VTys.relabel, iht f hf, ihts f hf]
  · intro s t ht ih f hf
    exact congrArg CTy.ret (ih f hf)
  · intro es s ts r he ht hr iht ihr f hf
    have hes : EffectSet.relabel f es = es := by
      apply effects_relabel_fixed
      intro l hl
      obtain ⟨c, hc, hl⟩ := List.mem_flatMap.mp hl
      exact fixes_resource hf (he c hc) l hl
    simp only [CTy.relabel, hes, iht f hf, ihr f hf]
  · intro s r caps hr ih f hf
    simp only [CTy.relabel, ih f hf]
))

theorem vwf_relabel_fixed (h : VWF s t) (f : Nat → Nat) (hf : Fixes f s.labels) : t.relabel f = t := by
  wf_fixed VWF.rec h f hf

theorem vwfs_relabel_fixed (h : VWFs s ts) (f : Nat → Nat) (hf : Fixes f s.labels) : VTys.relabel f ts = ts := by
  wf_fixed VWFs.rec h f hf

theorem Included.map {xs ys : List α} (h : Included xs ys) (g : α → β) : Included (xs.map g) (ys.map g) := by
  intro y hy
  obtain ⟨x, hx, rfl⟩ := List.mem_map.mp hy
  exact List.mem_map.mpr ⟨x, h x hx, rfl⟩

macro "wf_relabel" rec:ident hh:ident ff:ident : tactic => `(tactic| (
  refine $rec
    (motive_1 := fun s t _ => VWF (Scope.relabel $ff s) (t.relabel $ff))
    (motive_2 := fun s ts _ => VWFs (Scope.relabel $ff s) (VTys.relabel $ff ts))
    (motive_3 := fun s r _ => CWF (Scope.relabel $ff s) (r.relabel $ff))
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ $hh
  · intros; apply VWF.pure; assumption
  · intro c s hc
    exact .cap (List.mem_map.mpr ⟨_, hc, rfl⟩)
  · intro s ts ht ih
    exact .tuple ih
  · intro captures s r hi hr ih
    exact .thunk (hi.map _) ih
  · exact .nil
  · intro s t ts ht hts iht ihts
    exact .cons iht ihts
  · intro s t ht ih
    exact .ret ih
  · intro es s ts r he ht hr iht ihr
    refine .fn ?_ iht ihr
    intro c hc
    obtain ⟨c0, hc0, heq⟩ := List.mem_map.mp hc
    exact List.mem_map.mpr ⟨_, he c0 hc0, congrArg Resource.capability heq⟩
  · intro s r caps hr ih
    exact .handler ih
))

theorem vwf_relabel (h : VWF s t) (f : Nat → Nat) : VWF (Scope.relabel f s) (t.relabel f) := by
  wf_relabel VWF.rec h f

theorem cwf_relabel (h : CWF s r) (f : Nat → Nat) : CWF (Scope.relabel f s) (r.relabel f) := by
  wf_relabel CWF.rec h f

theorem capEffects_relabel (s : Scope) (f : Nat → Nat) :
    (Scope.relabel f s).filterMap (fun r => match r with | .capability c => some c | .abort _ => none) =
    EffectSet.relabel f (s.filterMap (fun r => match r with | .capability c => some c | .abort _ => none)) := by
  induction s with
  | nil => rfl
  | cons r s ih =>
    simp only [Scope.relabel, EffectSet.relabel] at ih ⊢
    cases r <;> simp [Resource.relabel, ih]

theorem resumption_relabel (s : Scope) (f : Nat → Nat) :
    ResumptionScope (Scope.relabel f s) = Scope.relabel f (ResumptionScope s) := by
  induction s with
  | nil => rfl
  | cons r s ih =>
    simp only [ResumptionScope, Scope.relabel] at ih ⊢
    cases r <;> simp [Resource.relabel, ih]

theorem capRefs_relabel (l : Nat) (ns : List (String × String)) (f : Nat → Nat) :
    EffectSet.relabel f (capRefs l ns) = capRefs (f l) ns := by
  simp only [EffectSet.relabel, capRefs, List.map_map]
  rfl

theorem capScope_relabel (l : Nat) (ns : List (String × String)) (f : Nat → Nat) :
    Scope.relabel f (capScope l ns) = capScope (f l) ns := by
  simp only [Scope.relabel, capScope, capRefs, List.map_map]
  rfl

def Clause.relabel (f : Nat → Nat) : Clause → Clause
  | .mk cap op ts b => .mk cap op (VTys.relabel f ts) (b.relabel f)

theorem clauses_relabel_map (cs : List Clause) (f : Nat → Nat) :
    Clauses.relabel f cs = cs.map (Clause.relabel f) := by
  induction cs with
  | nil => rfl
  | cons c cs ih => cases c; simp only [Clauses.relabel, Clause.relabel, List.map_cons, ih]

theorem operation_relabel_fixed (hsig : sig.WellFormed) (ho : OperationAt sig cap op o) (f : Nat → Nat) :
    VTys.relabel f o.params = o.params ∧ o.result.relabel f = o.result := by
  obtain ⟨d, hd, _, hom, _⟩ := ho
  obtain ⟨hp, hr⟩ := (hsig.2 d hd).2 o hom
  exact ⟨vwfs_relabel_fixed hp f fixes_nil, vwf_relabel_fixed hr f fixes_nil⟩


@[simp] theorem scope_relabel_append (xs ys : Scope) (f : Nat → Nat) :
    Scope.relabel f (xs ++ ys) = Scope.relabel f xs ++ Scope.relabel f ys := List.map_append
@[simp] theorem scope_relabel_cons (r : Resource) (s : Scope) (f : Nat → Nat) :
    Scope.relabel f (r :: s) = r.relabel f :: Scope.relabel f s := rfl
@[simp] theorem effects_relabel_append (xs ys : EffectSet) (f : Nat → Nat) :
    EffectSet.relabel f (xs ++ ys) = EffectSet.relabel f xs ++ EffectSet.relabel f ys := List.map_append
@[simp] theorem abortEnv_relabel_cons (l : Nat) (r : VTy) (A : AbortEnv) (f : Nat → Nat) :
    AbortEnv.relabel f ((l, r) :: A) = (f l, r.relabel f) :: AbortEnv.relabel f A := rfl
@[simp] theorem vtys_relabel_append (xs ys : List VTy) (f : Nat → Nat) :
    VTys.relabel f (xs ++ ys) = VTys.relabel f xs ++ VTys.relabel f ys := by
  simp only [vtys_relabel_map, List.map_append]

def Clause.relabelBody (f : Nat → Nat) : Clause → Clause
  | .mk cap op ts b => .mk cap op ts (b.relabel f)

theorem clauses_relabel_closed (cs : List Clause) (f : Nat → Nat)
    (h : ∀ cap op ts b, Clause.mk cap op ts b ∈ cs → VTys.relabel f ts = ts) :
    Clauses.relabel f cs = cs.map (Clause.relabelBody f) := by
  induction cs with
  | nil => rfl
  | cons c cs ih =>
    cases c with
    | mk cap op ts b =>
      simp only [Clauses.relabel, List.map_cons, Clause.relabelBody,
        h cap op ts b (by simp), ih (fun cap op ts b hm => h cap op ts b (by simp [hm]))]

def Surjective (f : Nat → Nat) : Prop := ∀ k, ∃ j, f j = k

macro "relabel_ff_typed" rec:ident sg:ident hh:ident ff:ident hf:ident hsg:ident hff:ident : tactic => `(tactic| (
  refine $rec
    (motive_1 := fun s A Γ v t _ => v.FrameFree → ValTy $sg (Scope.relabel $ff s) (AbortEnv.relabel $ff A)
      (VTys.relabel $ff Γ) (v.relabel $ff) (t.relabel $ff))
    (motive_2 := fun s A Γ vs ts _ => Vals.FrameFree vs → ValsTy $sg (Scope.relabel $ff s) (AbortEnv.relabel $ff A)
      (VTys.relabel $ff Γ) (Vals.relabel $ff vs) (VTys.relabel $ff ts))
    (motive_3 := fun s A Γ es c r _ => FrameFree c → CompTy $sg (Scope.relabel $ff s) (AbortEnv.relabel $ff A)
      (VTys.relabel $ff Γ) (EffectSet.relabel $ff es) (c.relabel $ff) (r.relabel $ff))
    (motive_4 := fun s A Γ es r cs caps _ => Clauses.FrameFree cs → ClausesTy $sg (Scope.relabel $ff s) (AbortEnv.relabel $ff A)
      (VTys.relabel $ff Γ) (EffectSet.relabel $ff es) (r.relabel $ff) (Clauses.relabel $ff cs) caps)
    (motive_5 := fun s A Γ es r bs _ => Bindings.FrameFree bs → BlockHandlersIndependent $sg (Scope.relabel $ff s) (AbortEnv.relabel $ff A)
      (VTys.relabel $ff Γ) (EffectSet.relabel $ff es) (r.relabel $ff) (Bindings.relabel $ff bs))
    (motive_6 := fun _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ $hh $hff
  · intro Γ i t s A hi hw ff
    exact .var (by simp only [vtys_relabel_map, List.getElem?_map, hi, Option.map_some]) (vwf_relabel hw $ff)
  · intros; apply ValTy.pure; assumption
  · intro s l a cap A Γ hm ff
    exact .cap (List.mem_map.mpr ⟨_, hm, rfl⟩)
  · intro s A Γ vs ts hv ih ff
    exact .tuple (ih ff)
  · intro captures s r A Γ c hc hw hb ih ff
    refine .thunk (hc.map _) (cwf_relabel hw $ff) ?_
    exact (capEffects_relabel captures $ff).symm ▸ ih ff
  · intros; exact .nil
  · intro s A Γ v t vs ts hv hvs ihv ihvs ff
    exact .cons (ihv ff.1) (ihvs ff.2)
  · intros; apply CompTy.pure; assumption
  · intro s A Γ v t es hv ih ff
    exact .ret (ih ff)
  · intro s A Γ es c t b r hc hb ihc ihb ff
    exact .letE (ihc ff.1) (ihb ff.2)
  · intro s A Γ v captures r es hv he ih ff
    refine .force (ih ff) ?_
    intro c hc
    obtain ⟨r0, hr0, heq⟩ := List.mem_map.mp hc
    cases r0 with
    | abort l => cases heq
    | capability c0 =>
      have hc0 : c0.relabel $ff = c := Resource.capability.inj heq
      exact List.mem_map.mpr ⟨c0, he c0 hr0, hc0⟩
  · intro s fs ts r A Γ b es hw hb ih ff
    have hi := ih ff
    simp only [vtys_relabel_append] at hi
    exact .fn (cwf_relabel hw $ff) hi
  · intro s A Γ es c fs ts r vs hc he hv ihc ihv ff
    exact .app (ihc ff.1) (he.map _) (ihv ff.2)
  · intro s r A Γ es cs caps hw hn hc ih ff
    exact .handler (vwf_relabel hw $ff) hn (ih ff)
  · intro s r bs A Γ es b hw hn hh hb ihh ihb ff
    refine .withE (vwf_relabel hw $ff) (by simpa only [names_relabel] using hn) (ihh ff.1) ?_
    intro k hfresh hscope
    obtain ⟨j, hj⟩ := $hf k
    have hfresh' : Fresh j (.withE bs b) := by
      intro hm
      apply hfresh
      exact (labels_relabel_comp (.withE bs b) $ff).symm ▸ List.mem_map.mpr ⟨j, hm, hj⟩
    have hscope' : j ∉ s.labels := by
      intro hm
      apply hscope
      exact (scope_labels_relabel s $ff).symm ▸ List.mem_map.mpr ⟨j, hm, hj⟩
    have hi := ihb j hfresh' hscope' (instantiate_frameFree ff.2 (capValues_frameFree _ _))
    simp only [scope_relabel_append, effects_relabel_append, capScope_relabel, capRefs_relabel,
      hj, relabel_instantiate, relabel_capValues] at hi
    simpa only [names_relabel, CTy.relabel] using hi
  · intro l r A s Γ v es t ha hm hv hw ih ff
    exact .abortAt (List.mem_map.mpr ⟨_, ha, rfl⟩)
      (List.mem_map.mpr ⟨_, hm, rfl⟩) (ih ff)
      (resumption_relabel s $ff ▸ vwf_relabel hw $ff)
  · intro s A Γ c ref es op o vs hv he ho hvs hw ihv ihvs ff
    have ihv := ihv ff.1
    have ihvs := ihvs ff.2
    obtain ⟨hp, hr⟩ := operation_relabel_fixed $hsg ho $ff
    have ho' : OperationAt $sg (ref.relabel $ff).cap op o := by
      cases ref <;> exact ho
    rw [hp] at ihvs
    simp only [Comp.relabel, CTy.relabel, hr]
    exact .perform ihv (List.mem_map.mpr ⟨_, he, rfl⟩) ho' ihvs
      (by simpa only [resumption_relabel, hr] using vwf_relabel hw $ff)
  · intro s l r ns A Γ es cs b hfr hw hn hc hb ihc ihb ff
    exact False.elim ff
  · intro s A Γ es c r t hc hsub hw ih ff
    refine .sub (ih ff) ?_ (cwf_relabel hw $ff)
    cases hsub with
    | refl => exact .refl
    | fn he => exact .fn (he.map _)
  · intro s A Γ es c r fs hc he ih ff
    exact .effects (ih ff) (he.map _)
  · intro caps cs s r A Γ es declared sound complete bodies ih ff
    have hmap := clauses_relabel_closed cs $ff (by
      intro cap op ts b hm
      obtain ⟨_, o, ho, heq⟩ := sound cap op ts b hm
      rw [heq]
      exact (operation_relabel_fixed $hsg ho $ff).1)
    refine .intro declared ?_ ?_ ?_
    · intro cap op ts b hm
      obtain ⟨cl, hold, heq⟩ := List.mem_map.mp (hmap ▸ hm)
      cases cl with
      | mk cap' op' ts' b' => cases heq; exact sound _ _ _ b' hold
    · intro cap hc op o ho
      obtain ⟨b, hb⟩ := complete cap hc op o ho
      exact ⟨b.relabel $ff, hmap.symm ▸ List.mem_map.mpr ⟨_, hb, rfl⟩⟩
    · intro cap op o b hc ho hm k hfr
      obtain ⟨cl, hold, heq⟩ := List.mem_map.mp (hmap ▸ hm)
      cases cl with
      | mk cap' op' ts' b' =>
        cases heq
        obtain ⟨j, hj⟩ := $hf k
        have hfr' : j ∉ s.labels := by
          intro hm
          apply hfr
          exact (scope_labels_relabel s $ff).symm ▸ List.mem_map.mpr ⟨j, hm, hj⟩
        have hi := ih cap op o b' hc ho hold j hfr'
          (labelAbort_frameFree_comp j b' (clauses_frameFree_body ff hold))
        simpa only [scope_relabel_cons, abortEnv_relabel_cons, vtys_relabel_append,
          Resource.relabel, hj, relabel_label_comp,
          (operation_relabel_fixed $hsg ho $ff).1, (operation_relabel_fixed $hsg ho $ff).2,
          CTy.relabel] using hi
  · intros; exact .nil
  · intro s A Γ es h r bs ns hh hb ihh ihb ff
    exact .cons (ihh ff.1) (ihb ff.2)
  · intros; trivial
))

theorem relabel_frameFree_comp (h : CompTy sig s A Γ es c r) (hff : FrameFree c)
    (hsig : sig.WellFormed) (f : Nat → Nat) (hf : Surjective f) :
    CompTy sig (Scope.relabel f s) (AbortEnv.relabel f A) (VTys.relabel f Γ)
      (EffectSet.relabel f es) (c.relabel f) (r.relabel f) := by
  relabel_ff_typed CompTy.rec sig h f hf hsig hff


def AbortEnv.labels (A : AbortEnv) : List Nat := A.flatMap fun (l, t) => l :: t.labels

theorem abortEnv_relabel_fixed (A : AbortEnv) (h : Fixes f A.labels) : AbortEnv.relabel f A = A := by
  apply list_map_fixed
  intro x hx
  rcases x with ⟨l, t⟩
  have hl := h l (List.mem_flatMap.mpr ⟨(l,t), hx, by simp⟩)
  have ht := vty_relabel_fixed t (fun k hk => h k (List.mem_flatMap.mpr ⟨(l,t), hx, by simp [hk]⟩))
  simp only [hl, ht]

def Below (xs : List Nat) (k : Nat) : Prop := ∀ l ∈ xs, l < k

theorem bound_exists (xs : List Nat) : ∃ k, Below xs k := by
  have bound : ∀ k ∈ xs, k ≤ xs.foldr Nat.max 0 := by
    induction xs with
    | nil => simp
    | cons x xs ih =>
      intro k hk
      rcases List.mem_cons.mp hk with rfl | hk
      · exact Nat.le_max_left _ _
      · exact Nat.le_trans (ih k hk) (Nat.le_max_right _ _)
  exact ⟨xs.foldr Nat.max 0 + 1, fun l hl => by have := bound l hl; omega⟩

def freshen (k l : Nat) (j : Nat) : Nat :=
  if j < k then j else if j = k then l else j - 1

@[simp] theorem freshen_self (k l : Nat) : freshen k l k = l := by simp [freshen]

theorem freshen_surjective (k l : Nat) : Surjective (freshen k l) := by
  intro n
  by_cases hn : n < k
  · exact ⟨n, by simp [freshen, hn]⟩
  · exact ⟨n+1, by simp [freshen, show ¬n+1 < k by omega, show n+1 ≠ k by omega]⟩

theorem freshen_fixed (h : Below xs k) (l : Nat) : Fixes (freshen k l) xs := by
  intro j hj
  simp only [freshen, ite_eq_left (h j hj)]

theorem reopen_clause (hsig : sig.WellFormed) (hff : FrameFree b)
    (hj : Below (Scope.labels s ++ AbortEnv.labels A ++ VTys.labels Γ ++ es.flatMap CapRef.labels ++
      r.labels ++ b.labels ++ VTys.labels ts ++ q.labels) j)
    (h : CompTy sig (.abort j :: s) ((j,r)::A) (ts ++ Γ) es (b.labelAbort j) (.ret q)) (l : Nat) :
    CompTy sig (.abort l :: s) ((l,r)::A) (ts ++ Γ) es (b.labelAbort l) (.ret q) := by
  have hf := freshen_fixed hj l
  simp only [fixes_append] at hf
  rcases hf with ⟨⟨⟨⟨⟨⟨⟨hs, ha⟩, hg⟩, he⟩, hr⟩, hb⟩, ht⟩, hq⟩
  have hi := relabel_frameFree_comp h (labelAbort_frameFree_comp j b hff) hsig
    (freshen j l) (freshen_surjective j l)
  simpa only [scope_relabel_cons, Resource.relabel, abortEnv_relabel_cons, vtys_relabel_append,
    CTy.relabel, freshen_self, scope_relabel_fixed s hs, abortEnv_relabel_fixed A ha,
    vtys_relabel_fixed Γ hg, effects_relabel_fixed es he, vty_relabel_fixed r hr,
    vty_relabel_fixed q hq, vtys_relabel_fixed ts ht, relabel_label_comp,
    relabel_fixed_comp b hb] using hi

def AbortIncluded (A B : AbortEnv) (s : Scope) : Prop :=
  ∀ l t, (l,t) ∈ A → Resource.abort l ∈ s → (l,t) ∈ B

theorem abort_capScope (l k : Nat) (ns : List (String × String)) : Resource.abort l ∉ capScope k ns := by
  intro hm
  obtain ⟨ref, _, he⟩ := List.mem_map.mp hm
  cases he

theorem AbortIncluded.capScope (hi : AbortIncluded A B s) (k : Nat) (ns : List (String × String)) :
    AbortIncluded A B (capScope k ns ++ s) := by
  intro l t ha hm
  rcases List.mem_append.mp hm with hm | hm
  · exact False.elim (abort_capScope l k ns hm)
  · exact hi l t ha hm

theorem AbortIncluded.mono (hi : AbortIncluded A B s) (hc : Included captures s) :
    AbortIncluded A B captures := by
  intro l t ha hm
  exact hi l t ha (hc _ hm)

macro "abort_strengthen" rec:ident sg:ident hh:ident ff:ident bb:ident hi:ident hsg:ident : tactic => `(tactic| (
  refine $rec
    (motive_1 := fun s A Γ v t _ => v.FrameFree → ∀ B, AbortIncluded A B s → ValTy $sg s B Γ v t)
    (motive_2 := fun s A Γ vs ts _ => Vals.FrameFree vs → ∀ B, AbortIncluded A B s → ValsTy $sg s B Γ vs ts)
    (motive_3 := fun s A Γ es c r _ => FrameFree c → ∀ B, AbortIncluded A B s → CompTy $sg s B Γ es c r)
    (motive_4 := fun s A Γ es r cs caps _ => Clauses.FrameFree cs → ∀ B, AbortIncluded A B s → ClausesTy $sg s B Γ es r cs caps)
    (motive_5 := fun s A Γ es r bs _ => Bindings.FrameFree bs → ∀ B, AbortIncluded A B s → BlockHandlersIndependent $sg s B Γ es r bs)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ $hh $ff $bb $hi
  · intros; apply ValTy.var <;> assumption
  · intros; apply ValTy.pure; assumption
  · intros; apply ValTy.cap; assumption
  · intro s A Γ vs ts hv ih ff B hi
    exact .tuple (ih ff B hi)
  · intro captures s r A Γ c hc hw hb ih ff B hi
    exact .thunk hc hw (ih ff B (hi.mono hc))
  · intros; exact .nil
  · intro s A Γ v t vs ts hv hvs ihv ihvs ff B hi
    exact .cons (ihv ff.1 B hi) (ihvs ff.2 B hi)
  · intros; apply CompTy.pure; assumption
  · intro s A Γ v t es hv ih ff B hi
    exact .ret (ih ff B hi)
  · intro s A Γ es c t b r hc hb ihc ihb ff B hi
    exact .letE (ihc ff.1 B hi) (ihb ff.2 B hi)
  · intro s A Γ v captures r es hv he ih ff B hi
    exact .force (ih ff B hi) he
  · intro s fs ts r A Γ b es hw hb ih ff B hi
    exact .fn hw (ih ff B hi)
  · intro s A Γ es c fs ts r vs hc he hv ihc ihv ff B hi
    exact .app (ihc ff.1 B hi) he (ihv ff.2 B hi)
  · intro s r A Γ es cs caps hw hn hc ih ff B hi
    exact .handler hw hn (ih ff B hi)
  · intro s r bs A Γ es b hw hn hh hb ihh ihb ff B hi
    refine .withE hw hn (ihh ff.1 B hi) ?_
    intro l hf hs
    exact ihb l hf hs (instantiate_frameFree ff.2 (capValues_frameFree _ _)) B (hi.capScope _ _)
  · intro A l r s Γ v es t ha hm hv hw ih ff B hi
    exact .abortAt (hi l r ha hm) hm (ih ff B hi) hw
  · intro s A Γ c ref es op o vs hv he ho hvs hw ihv ihvs ff B hi
    exact .perform (ihv ff.1 B hi) he ho (ihvs ff.2 B hi) hw
  · intro s l r ns A Γ es cs b hf hw hn hc hb ihc ihb ff
    exact False.elim ff
  · intro s A Γ es c r t hc hs hw ih ff B hi
    exact .sub (ih ff B hi) hs hw
  · intro s A Γ es c r fs hc hs ih ff B hi
    exact .effects (ih ff B hi) hs
  · intro caps cs s r A Γ es declared sound complete bodies ih ff B hi
    refine .intro declared sound complete ?_
    intro cap op o b hc ho hm l hl
    obtain ⟨j, hj⟩ := bound_exists (Scope.labels s ++ AbortEnv.labels B ++ VTys.labels Γ ++
      es.flatMap CapRef.labels ++ r.labels ++ b.labels ++ VTys.labels o.params ++ o.result.labels ++ AbortEnv.labels A)
    have hjs : j ∉ Scope.labels s := by
      intro hm
      have := hj j (by simp only [List.mem_append]; simp [hm])
      omega
    have hja : ∀ t, (j,t) ∉ A := by
      intro t hm
      have hm' : j ∈ AbortEnv.labels A := List.mem_flatMap.mpr ⟨(j,t), hm, by simp⟩
      have := hj j (by simp only [List.mem_append]; exact Or.inr hm')
      omega
    have hff := clauses_frameFree_body ff hm
    have ht := ih cap op o b hc ho hm j hjs (labelAbort_frameFree_comp j b hff) ((j,r)::B) (by
      intro k t ha hs
      rcases List.mem_cons.mp ha with he | ha
      · exact List.mem_cons.mpr (Or.inl he)
      · rcases List.mem_cons.mp hs with he | hs
        · have hk : k = j := Resource.abort.inj he
          exact False.elim (hja t (hk ▸ ha))
        · exact List.mem_cons.mpr (Or.inr (hi k t ha hs)))
    exact reopen_clause $hsg hff (fun k hk => hj k (List.mem_append_left _ hk)) ht l
  · intros; exact .nil
  · intro s A Γ es h r bs ns hh hb ihh ihb ff B hi
    exact .cons (ihh ff.1 B hi) (ihb ff.2 B hi)
  · intros; trivial
))

theorem abort_strengthen_val (h : ValTy sig s A Γ v t) (ff : v.FrameFree)
    (hsig : sig.WellFormed) (B : AbortEnv) (hi : AbortIncluded A B s) :
    ValTy sig s B Γ v t := by
  abort_strengthen ValTy.rec sig h ff B hi hsig

theorem abort_strengthen_comp (h : CompTy sig s A Γ es c r) (ff : FrameFree c)
    (hsig : sig.WellFormed) (B : AbortEnv) (hi : AbortIncluded A B s) :
    CompTy sig s B Γ es c r := by
  abort_strengthen CompTy.rec sig h ff B hi hsig

theorem with_body_all_labels (hsig : sig.WellFormed) (ff : FrameFree b)
    (hb : ∀ j, Fresh j (.withE bs b) → j ∉ Scope.labels s →
      CompTy sig (capScope j (Bindings.names bs) ++ s) A Γ (capRefs j (Bindings.names bs) ++ es)
        (instantiate b (capValues j (Bindings.names bs))) (.ret r)) (l : Nat) :
    CompTy sig (capScope l (Bindings.names bs) ++ s) A Γ (capRefs l (Bindings.names bs) ++ es)
      (instantiate b (capValues l (Bindings.names bs))) (.ret r) := by
  obtain ⟨j, hj⟩ := bound_exists (Scope.labels s ++ AbortEnv.labels A ++ VTys.labels Γ ++
    es.flatMap CapRef.labels ++ r.labels ++ b.labels ++ Bindings.labels bs)
  have hf := freshen_fixed hj l
  simp only [fixes_append] at hf
  rcases hf with ⟨⟨⟨⟨⟨⟨hs, ha⟩, hg⟩, he⟩, hr⟩, hbody⟩, _⟩
  have hjs : j ∉ Scope.labels s := by
    intro hm
    have := hj j (by simp only [List.mem_append]; simp [hm])
    omega
  have hjc : Fresh j (.withE bs b) := by
    intro hm
    simp only [Comp.labels, List.mem_append] at hm
    rcases hm with hm | hm
    · have := hj j (by simp only [List.mem_append]; simp [hm]); omega
    · have := hj j (by simp only [List.mem_append]; simp [hm]); omega
  have ht := hb j hjc hjs
  have hi := relabel_frameFree_comp ht (instantiate_frameFree ff (capValues_frameFree _ _)) hsig
    (freshen j l) (freshen_surjective j l)
  simpa only [scope_relabel_append, effects_relabel_append, capScope_relabel, capRefs_relabel,
    CTy.relabel, freshen_self, scope_relabel_fixed s hs, abortEnv_relabel_fixed A ha,
    vtys_relabel_fixed Γ hg, effects_relabel_fixed es he, vty_relabel_fixed r hr,
    relabel_instantiate, relabel_fixed_comp b hbody, relabel_capValues] using hi

theorem clauses_effects (h : ClausesTy sig s A Γ es r cs caps) (he : Included es fs) :
    ClausesTy sig s A Γ fs r cs caps := by
  cases h with
  | intro hd hs hc hb => exact .intro hd hs hc (fun cap op o b hm ho hc l hf => .effects (hb cap op o b hm ho hc l hf) he)

theorem bindings_effects (h : BlockHandlersIndependent sig s A Γ es r bs) (he : Included es fs) :
    BlockHandlersIndependent sig s A Γ fs r bs := by
  induction bs with
  | nil => exact .nil
  | cons binding bs ih =>
    cases h with
    | cons hh hb => exact .cons (.effects hh he) (ih hb)

theorem frameClauses_effects (h : FrameClausesTy sig s A Γ es l r cs ns) (he : Included es fs) :
    FrameClausesTy sig s A Γ fs l r cs ns := by
  cases h with
  | intro hc hs hb => exact .intro hc hs (fun a cap op o b hn ho hm => .effects (hb a cap op o b hn ho hm) he)

def HeadTy (sig : Signature) (s : Scope) (A : AbortEnv) (Γ : List VTy) (es : EffectSet) : Comp → CTy → Prop
  | .pure c, r => ∃ t, r = .ret (.pure t) ∧ Core.CompTy [] [] [] c (.ret t)
  | .ret v, r => ∃ t, r = .ret t ∧ ValTy sig s A Γ v t
  | .letE c b, r => ∃ t, CompTy sig s A Γ es c (.ret t) ∧ CompTy sig s A (t::Γ) es b r
  | .force v, r => ∃ captures, ValTy sig s A Γ v (.thunk captures r) ∧
      ∀ c, Resource.capability c ∈ captures → c ∈ es
  | .fn fs ts b, r => ∃ q, r = .fn fs ts q ∧ CWF s (.fn fs ts q) ∧ CompTy sig s A (ts++Γ) fs b q
  | .app c vs, r => ∃ fs ts, CompTy sig s A Γ es c (.fn fs ts r) ∧ Included fs es ∧ ValsTy sig s A Γ vs ts
  | .handler t cs, r => ∃ caps, r = .handler t caps ∧ VWF s t ∧ caps.Nodup ∧ ClausesTy sig s A Γ es t cs caps
  | .withE bs b, r => ∃ t, r = .ret t ∧ VWF s t ∧ ((Bindings.names bs).map Prod.fst).Nodup ∧
      BlockHandlersIndependent sig s A Γ es t bs ∧
      ∀ l, Fresh l (.withE bs b) → l ∉ Scope.labels s →
        CompTy sig (capScope l (Bindings.names bs) ++ s) A Γ (capRefs l (Bindings.names bs) ++ es)
          (instantiate b (capValues l (Bindings.names bs))) (.ret t)
  | .perform c op vs, r => ∃ ref o, r = .ret o.result ∧ ValTy sig s A Γ c (.cap ref) ∧ ref ∈ es ∧
      OperationAt sig ref.cap op o ∧ ValsTy sig s A Γ vs o.params ∧ VWF (ResumptionScope s) o.result
  | .abort _, _ => False
  | .abortAt l v, q => ∃ t r, q = .ret t ∧ (l,r) ∈ A ∧ Resource.abort l ∈ s ∧ ValTy sig s A Γ v r ∧ VWF (ResumptionScope s) r
  | .frame l cs b, q => ∃ r ns, q = .ret r ∧ l ∉ Scope.labels s ∧ VWF s r ∧ (ns.map Prod.fst).Nodup ∧
      FrameClausesTy sig (capScope l ns ++ s) A Γ (capRefs l ns ++ es) l r cs ns ∧
      CompTy sig (.abort l :: (capScope l ns ++ s)) ((l,r)::A) Γ (capRefs l ns ++ es) b (.ret r)

theorem head_comp (h : HeadTy sig s A Γ es c r) : CompTy sig s A Γ es c r := by
  cases c with
  | pure c => obtain ⟨t,rfl,h⟩ := h; exact .pure h
  | ret v => obtain ⟨t,rfl,h⟩ := h; exact .ret h
  | letE c b => obtain ⟨t,hc,hb⟩ := h; exact .letE hc hb
  | force v => obtain ⟨captures,hv,he⟩ := h; exact .force hv he
  | fn fs ts b => obtain ⟨q,rfl,hw,hb⟩ := h; exact .fn hw hb
  | app c vs => obtain ⟨fs,ts,hc,he,hv⟩ := h; exact .app hc he hv
  | handler t cs => obtain ⟨caps,rfl,hw,hn,hc⟩ := h; exact .handler hw hn hc
  | withE bs b => obtain ⟨t,rfl,hw,hn,hh,hb⟩ := h; exact .withE hw hn hh hb
  | perform c op vs => obtain ⟨ref,o,rfl,hv,he,ho,hvs,hw⟩ := h; exact .perform hv he ho hvs hw
  | abort v => exact False.elim h
  | abortAt l v => obtain ⟨t,r,rfl,ha,hm,hv,hw⟩ := h; exact .abortAt ha hm hv hw
  | frame l cs b => obtain ⟨r,ns,rfl,hf,hw,hn,hc,hb⟩ := h; exact .frame hf hw hn hc hb

theorem head_effects (h : HeadTy sig s A Γ es c r) (he : Included es fs) : HeadTy sig s A Γ fs c r := by
  cases c with
  | pure c => exact h
  | ret v => exact h
  | letE c b => obtain ⟨t,hc,hb⟩ := h; exact ⟨t,.effects hc he,.effects hb he⟩
  | force v => obtain ⟨captures,hv,hc⟩ := h; exact ⟨captures,hv,fun c hm => he _ (hc c hm)⟩
  | fn es ts b => exact h
  | app c vs => obtain ⟨es0,ts,hc,hs,hv⟩ := h; exact ⟨es0,ts,.effects hc he,hs.trans he,hv⟩
  | handler t cs => obtain ⟨caps,hr,hw,hn,hc⟩ := h; exact ⟨caps,hr,hw,hn,clauses_effects hc he⟩
  | withE bs b =>
    obtain ⟨t,hr,hw,hn,hh,hb⟩ := h
    exact ⟨t,hr,hw,hn,bindings_effects hh he,fun l hf hs => .effects (hb l hf hs) (he.append_left _)⟩
  | perform c op vs => obtain ⟨ref,o,hr,hv,hc,ho,hvs,hw⟩ := h; exact ⟨ref,o,hr,hv,he _ hc,ho,hvs,hw⟩
  | abort v => exact h
  | abortAt l v => exact h
  | frame l cs b =>
    obtain ⟨t,ns,hr,hf,hw,hn,hc,hb⟩ := h
    exact ⟨t,ns,hr,hf,hw,hn,frameClauses_effects hc (he.append_left _),.effects hb (he.append_left _)⟩

theorem SubC.trans (h : SubC r t) (ht : SubC t q) : SubC r q := by
  cases h with
  | refl => exact ht
  | fn he => cases ht with
    | refl => exact .fn he
    | fn hf => exact .fn (he.trans hf)

def Exposed (sig : Signature) (s : Scope) (A : AbortEnv) (Γ : List VTy) (es : EffectSet) (c : Comp) (r : CTy) : Prop :=
  ∃ q, HeadTy sig s A Γ es c q ∧ SubC q r ∧
    ∀ fs d, CompTy sig s A Γ fs d q → CompTy sig s A Γ fs d r

theorem expose (h : CompTy sig s A Γ es c r) : Exposed sig s A Γ es c r := by
  refine CompTy.rec
    (motive_1 := fun _ _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ _ _ _ => True)
    (motive_3 := fun s A Γ es c r _ => Exposed sig s A Γ es c r)
    (motive_4 := fun _ _ _ _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals try (intros; trivial)
  · intros
    exact ⟨_,⟨_,rfl,by assumption⟩,.refl,fun _ _ h => h⟩
  · intro s A Γ v t es hv ih
    exact ⟨_,⟨t,rfl,hv⟩,.refl,fun _ _ h => h⟩
  · intro s A Γ es c t b r hc hb ihc ihb
    exact ⟨_,⟨t,hc,hb⟩,.refl,fun _ _ h => h⟩
  · intro s A Γ v captures r es hv he ih
    exact ⟨_,⟨captures,hv,he⟩,.refl,fun _ _ h => h⟩
  · intro s fs ts r A Γ b es hw hb ih
    exact ⟨_,⟨r,rfl,hw,hb⟩,.refl,fun _ _ h => h⟩
  · intro s A Γ es c fs ts r vs hc he hv ihc ihv
    exact ⟨_,⟨fs,ts,hc,he,hv⟩,.refl,fun _ _ h => h⟩
  · intro s r A Γ es cs caps hw hn hc ih
    exact ⟨_,⟨caps,rfl,hw,hn,hc⟩,.refl,fun _ _ h => h⟩
  · intro s r bs A Γ es b hw hn hh hb ihh ihb
    exact ⟨_,⟨r,rfl,hw,hn,hh,hb⟩,.refl,fun _ _ h => h⟩
  · intro A l r s Γ v es t ha hm hv hw ih
    exact ⟨_,⟨t,r,rfl,ha,hm,hv,hw⟩,.refl,fun _ _ h => h⟩
  · intro s A Γ c ref es op o vs hv he ho hvs hw ihv ihvs
    exact ⟨_,⟨ref,o,rfl,hv,he,ho,hvs,hw⟩,.refl,fun _ _ h => h⟩
  · intro s l r ns A Γ es cs b hf hw hn hc hb ihc ihb
    exact ⟨_,⟨r,ns,rfl,hf,hw,hn,hc,hb⟩,.refl,fun _ _ h => h⟩
  · intro s A Γ es c r t hc hs hw ih
    obtain ⟨q,hq,hsub,hcast⟩ := ih
    exact ⟨q,hq,hsub.trans hs,fun fs d h => .sub (hcast fs d h) hs hw⟩
  · intro s A Γ es c r fs hc hs ih
    obtain ⟨q,hq,hsub,hcast⟩ := ih
    exact ⟨q,head_effects hq hs,hsub,hcast⟩

theorem abort_mem_labels (h : Resource.abort l ∈ s) : l ∈ Scope.labels s :=
  List.mem_flatMap.mpr ⟨.abort l,h,by simp [Resource.labels]⟩

def EnvOK (A : AbortEnv) (s : Scope) : Prop :=
  (∀ l t, (l,t) ∈ A → Resource.abort l ∈ s) ∧
  (∀ l t u, (l,t) ∈ A → (l,u) ∈ A → t = u)

theorem envOK_frame (h : EnvOK A s) (hf : l ∉ Scope.labels s) (ns : List (String × String)) :
    EnvOK ((l,r)::A) (.abort l :: (capScope l ns ++ s)) := by
  constructor
  · intro k t hm
    rcases List.mem_cons.mp hm with he | hm
    · cases he; simp
    · exact List.mem_cons.mpr (Or.inr (List.mem_append_right _ (h.1 k t hm)))
  · intro k t u ht hu
    rcases List.mem_cons.mp ht with ht | ht
    · cases ht
      rcases List.mem_cons.mp hu with hu | hu
      · cases hu; rfl
      · exact False.elim (hf (abort_mem_labels (h.1 l u hu)))
    · rcases List.mem_cons.mp hu with hu | hu
      · cases hu; exact False.elim (hf (abort_mem_labels (h.1 _ t ht)))
      · exact h.2 k t u ht hu

theorem scope_frame_included (s : Scope) (l : Nat) (ns : List (String × String)) :
    Included s (.abort l :: (capScope l ns ++ s)) := by
  intro x hx
  exact List.mem_cons.mpr (Or.inr (List.mem_append_right _ hx))

theorem abort_frame_back (hf : l ∉ Scope.labels s) : AbortIncluded ((l,r)::A) A s := by
  intro k t ha hs
  rcases List.mem_cons.mp ha with he | ha
  · cases he; exact False.elim (hf (abort_mem_labels hs))
  · exact ha

theorem bindings_focus (h : BlockHandlersIndependent sig s A Γ es r (done ++ (.mk ns c :: rest))) :
    CompTy sig s A Γ es c (.handler r (ns.map Prod.snd)) ∧
    (∀ d, CompTy sig s A Γ es d (.handler r (ns.map Prod.snd)) →
      BlockHandlersIndependent sig s A Γ es r (done ++ (.mk ns d :: rest))) := by
  induction done with
  | nil =>
    cases h with
    | cons hc hr => exact ⟨hc,fun d hd => .cons hd hr⟩
  | cons binding done ih =>
    cases h with
    | cons hb hr =>
      obtain ⟨hc,replace⟩ := ih hr
      exact ⟨hc,fun d hd => .cons hb (replace d hd)⟩

theorem names_append (xs ys : List Binding) : Bindings.names (xs ++ ys) = Bindings.names xs ++ Bindings.names ys := by
  induction xs with
  | nil => rfl
  | cons x xs ih => simp only [List.cons_append, Bindings.names, ih, List.append_assoc]

theorem names_binding_change (done rest : List Binding) (ns : List (String × String)) (c d : Comp) :
    Bindings.names (done ++ (.mk ns c :: rest)) = Bindings.names (done ++ (.mk ns d :: rest)) := by
  simp only [names_append, Bindings.names, Binding.names]

theorem cap_frame_back (hf : l ∉ Scope.labels s) (hk : k ∈ Scope.labels s)
    (hm : Resource.capability (.local k a cap) ∈ (.abort l :: (capScope l ns ++ s))) :
    Resource.capability (.local k a cap) ∈ s := by
  simp only [List.mem_cons, reduceCtorEq, false_or, List.mem_append] at hm
  rcases hm with hm | hm
  · obtain ⟨rfl,_⟩ := capScope_mem hm
    exact False.elim (hf hk)
  · exact hm

def Context.boundaries : Context → List Nat
  | .hole => []
  | .letE e _ | .app e _ | .binding _ _ e _ _ => e.boundaries
  | .frame l _ e => l :: e.boundaries

theorem capScope_label (hm : k ∈ Scope.labels (capScope l ns)) : k = l := by
  obtain ⟨resource,hr,hk⟩ := List.mem_flatMap.mp hm
  obtain ⟨ref,href,rfl⟩ := List.mem_map.mp hr
  obtain ⟨pair,_,rfl⟩ := List.mem_map.mp href
  simpa only [Resource.labels, CapRef.labels, List.mem_singleton] using hk

theorem scope_frame_labels (hm : k ∈ Scope.labels (.abort l :: (capScope l ns ++ s))) :
    k = l ∨ k ∈ Scope.labels s := by
  simp only [Scope.labels, List.flatMap_cons, List.flatMap_append, Resource.labels,
    List.mem_append, List.mem_singleton] at hm
  rcases hm with hm | hm | hm
  · exact Or.inl hm
  · exact Or.inl (capScope_label hm)
  · exact Or.inr hm

theorem bindings_labels_append (xs ys : List Binding) :
    Bindings.labels (xs ++ ys) = Bindings.labels xs ++ Bindings.labels ys := by
  induction xs with
  | nil => rfl
  | cons x xs ih => cases x; simp only [List.cons_append, Bindings.labels, ih, List.append_assoc]

theorem context_boundaries_labels (e : Context) (c : Comp) : Included e.boundaries (e.plug c).labels := by
  induction e with
  | hole => exact fun _ h => False.elim (List.not_mem_nil h)
  | letE e b ih => exact fun k hk => List.mem_append_left _ (ih k hk)
  | app e vs ih => exact fun k hk => List.mem_append_left _ (ih k hk)
  | frame l cs e ih =>
    intro k hk
    rcases List.mem_cons.mp hk with rfl | hk
    · exact List.mem_cons_self
    · exact List.mem_cons.mpr (Or.inr (List.mem_append_right _ (ih k hk)))
  | binding done ns e rest b ih =>
    intro k hk
    change k ∈ Bindings.labels (done ++ (.mk ns (e.plug c) :: rest)) ++ b.labels
    rw [bindings_labels_append]
    exact List.mem_append_left _ (List.mem_append_right _ (List.mem_append_left _ (ih k hk)))

inductive Focused (sig : Signature) (s : Scope) (A : AbortEnv) (Γ : List VTy) (es : EffectSet)
    (e : Context) (c : Comp) (r : CTy) : Prop where
  | mk (inner : Scope) (B : AbortEnv) (fs : EffectSet) (q : CTy)
      (typing : CompTy sig inner B Γ fs c q)
      (scopeGrow : Included s inner) (abortGrow : Included A B) (effectsGrow : Included es fs)
      (abortBack : AbortIncluded B A s)
      (capBack : ∀ k a cap, k ∈ Scope.labels s → Resource.capability (.local k a cap) ∈ inner →
        Resource.capability (.local k a cap) ∈ s)
      (bounds : Included (Scope.labels inner) (e.boundaries ++ Scope.labels s))
      (env : EnvOK A s → EnvOK B inner)
      (replace : ∀ d, CompTy sig inner B Γ fs d q → CompTy sig s A Γ es (e.plug d) r) :
      Focused sig s A Γ es e c r

theorem focus_typing (h : CompTy sig s A Γ es (e.plug c) r) (he : e.FrameFree)
    (hsig : sig.WellFormed) : Focused sig s A Γ es e c r := by
  induction e generalizing s A es r with
  | hole =>
    exact .mk s A es r h (Included.refl _) (Included.refl _) (Included.refl _)
      (fun _ _ ha _ => ha) (fun _ _ _ _ hm => hm) (Included.refl _) (fun h => h) (fun _ h => h)
  | letE e b ih =>
    obtain ⟨q,hq,_,cast⟩ := expose h
    obtain ⟨t,hc,hb⟩ := hq
    obtain ⟨inner,B,fs,q,hc,hs,ha,hfs,hback,hcap,hbounds,henv,replace⟩ := ih hc he.1
    exact .mk inner B fs q hc hs ha hfs hback hcap hbounds henv (fun d hd => cast es _ (.letE (replace d hd) hb))
  | app e vs ih =>
    obtain ⟨q,hq,_,cast⟩ := expose h
    obtain ⟨fs0,ts,hc,hfs0,hvs⟩ := hq
    obtain ⟨inner,B,fs,q,hc,hs,ha,hfs,hback,hcap,hbounds,henv,replace⟩ := ih hc he.1
    exact .mk inner B fs q hc hs ha hfs hback hcap hbounds henv (fun d hd => cast es _ (.app (replace d hd) hfs0 hvs))
  | frame l cs e ih =>
    obtain ⟨q,hq,_,cast⟩ := expose h
    obtain ⟨t,ns,rfl,hfresh,hw,hn,hcs,hb⟩ := hq
    obtain ⟨inner,B,fs,q,hc,hs,ha,hfs,hback,hcap,hbounds,henv,replace⟩ := ih hb he.2
    have hs0 := scope_frame_included s l ns
    have ha0 : Included A ((l,t)::A) := fun _ hx => List.mem_cons.mpr (Or.inr hx)
    have he0 : Included es (capRefs l ns ++ es) := fun _ hx => List.mem_append_right _ hx
    exact .mk inner B fs q hc (hs0.trans hs)
      (ha0.trans ha)
      (he0.trans hfs)
      (fun k u hb hm => abort_frame_back hfresh k u (hback k u hb (hs0 _ hm)) hm)
      (fun k a cap hk hm => cap_frame_back hfresh hk (hcap k a cap (scope_labels_mono hs0 k hk) hm))
      (by
        intro k hk
        rcases List.mem_append.mp (hbounds k hk) with hk | hk
        · exact List.mem_append_left _ (List.mem_cons.mpr (Or.inr hk))
        · rcases scope_frame_labels hk with rfl | hk
          · exact List.mem_append_left _ List.mem_cons_self
          · exact List.mem_append_right _ hk)
      (fun h => henv (envOK_frame h hfresh ns))
      (fun d hd => cast es _ (.frame hfresh hw hn hcs (replace d hd)))
  | binding done ns e rest b ih =>
    obtain ⟨q,hq,_,cast⟩ := expose h
    obtain ⟨t,rfl,hw,hn,hh,hb⟩ := hq
    obtain ⟨hc,replaceBindings⟩ := bindings_focus hh
    obtain ⟨inner,B,fs,q,hc,hs,ha,hfs,hback,hcap,hbounds,henv,replace⟩ := ih hc he.2.1
    refine .mk inner B fs q hc hs ha hfs hback hcap hbounds henv ?_
    intro d hd
    apply cast es
    refine .withE hw (by simpa only [← names_binding_change done rest ns (e.plug c) (e.plug d)] using hn)
      (replaceBindings _ (replace d hd)) ?_
    intro l hf hscope
    simpa only [← names_binding_change done rest ns (e.plug c) (e.plug d)] using
      with_body_all_labels hsig he.2.2.2 hb l

theorem operation_unique (hsig : sig.WellFormed) (h : OperationAt sig cap op o) (h' : OperationAt sig cap op o') : o = o' := by
  obtain ⟨d,hd,hn,ho,hop⟩ := h
  obtain ⟨d',hd',hn',ho',hop'⟩ := h'
  have he := Core.named_unique Capability.name hsig.1 hd hd' (hn.trans hn'.symm)
  subst d'
  exact Core.named_unique Operation.name (hsig.2 d hd).1 ho ho' (hop.trans hop'.symm)

theorem installClause_mem (h : Clause.mk a op ts b ∈ installClause l ns (.mk cap op0 ts0 b0)) :
    (a,cap) ∈ ns ∧ op = op0 ∧ ts = ts0 ∧ b = b0.labelAbort l := by
  obtain ⟨pair,hpair,he⟩ := List.mem_filterMap.mp h
  rcases pair with ⟨a0,cap0⟩
  by_cases hc : cap0 = cap
  · simp only [hc, ite_true, Option.some.injEq, Clause.mk.injEq] at he
    rcases he with ⟨rfl,rfl,rfl,rfl⟩
    exact ⟨hc ▸ hpair,rfl,rfl,rfl⟩
  · simp only [hc, ite_false] at he
    cases he

theorem installClause_has (hn : (a,cap) ∈ ns) :
    Clause.mk a op ts (b.labelAbort l) ∈ installClause l ns (.mk cap op ts b) := by
  apply List.mem_filterMap.mpr
  exact ⟨(a,cap),hn,by simp⟩

theorem install_origin (h : Clause.mk a op ts b ∈ install l ns cs) :
    ∃ cap b0, (a,cap) ∈ ns ∧ Clause.mk cap op ts b0 ∈ cs ∧ b = b0.labelAbort l := by
  induction cs with
  | nil => cases h
  | cons c cs ih =>
    rcases List.mem_append.mp h with h | h
    · cases c with
      | mk cap op0 ts0 b0 =>
        obtain ⟨hn,rfl,rfl,rfl⟩ := installClause_mem h
        exact ⟨cap,b0,hn,by simp,rfl⟩
    · obtain ⟨cap,b0,hn,hc,he⟩ := ih h
      exact ⟨cap,b0,hn,by simp [hc],he⟩

theorem install_has (hn : (a,cap) ∈ ns) (hc : Clause.mk cap op ts b ∈ cs) :
    Clause.mk a op ts (b.labelAbort l) ∈ install l ns cs := by
  induction cs with
  | nil => cases hc
  | cons c cs ih =>
    rcases List.mem_cons.mp hc with he | hc
    · cases he; exact List.mem_append_left _ (installClause_has hn)
    · exact List.mem_append_right _ (ih hc)

theorem handler_inv (h : CompTy sig s A Γ es (.handler t cs) (.handler r caps)) :
    t = r ∧ VWF s r ∧ caps.Nodup ∧ ClausesTy sig s A Γ es r cs caps := by
  obtain ⟨q,hq,hs,_⟩ := expose h
  obtain ⟨caps0,rfl,hw,hn,hc⟩ := hq
  cases hs
  exact ⟨rfl,hw,hn,hc⟩

theorem bindings_mem (h : BlockHandlersIndependent sig s A Γ es r bs) (hm : Binding.mk ns c ∈ bs) :
    CompTy sig s A Γ es c (.handler r (ns.map Prod.snd)) := by
  induction bs with
  | nil => cases hm
  | cons binding bs ih =>
    cases h with
    | cons hh hb =>
      rcases List.mem_cons.mp hm with he | hm
      · cases he; exact hh
      · exact ih hb hm

theorem names_binding_mem (h : Binding.mk ns c ∈ bs) : Included ns (Bindings.names bs) := by
  induction bs with
  | nil => cases h
  | cons binding bs ih =>
    rcases List.mem_cons.mp h with he | h
    · cases he; exact fun _ hm => List.mem_append_left _ hm
    · exact fun _ hm => List.mem_append_right _ (ih h _ hm)

theorem ready_origin (hr : Ready l bs cs) (hm : Clause.mk a op ts b ∈ cs) :
    ∃ ns t hcs cap b0, Binding.mk ns (.handler t hcs) ∈ bs ∧ (a,cap) ∈ ns ∧
      Clause.mk cap op ts b0 ∈ hcs ∧ b = b0.labelAbort l := by
  induction hr with
  | nil => cases hm
  | @cons bs rest ns t hcs hr ih =>
    rcases List.mem_append.mp hm with hm | hm
    · obtain ⟨cap,b0,hn,hc,he⟩ := install_origin hm
      exact ⟨ns,t,hcs,cap,b0,by simp,hn,hc,he⟩
    · obtain ⟨ns0,t0,hcs0,cap,b0,hbinding,hn,hc,he⟩ := ih hm
      exact ⟨ns0,t0,hcs0,cap,b0,by simp [hbinding],hn,hc,he⟩

theorem ready_complete (hr : Ready l bs cs) (hh : BlockHandlersIndependent sig s A Γ es r bs)
    (hn : (a,cap) ∈ Bindings.names bs) (ho : OperationAt sig cap op o) :
    ∃ b, Clause.mk a op o.params b ∈ cs := by
  induction hr with
  | nil => cases hn
  | @cons bs rest ns t hcs hr ih =>
    cases hh with
    | cons hhandler hh =>
      rcases List.mem_append.mp hn with hn | hn
      · obtain ⟨rfl,_,_,ht⟩ := handler_inv hhandler
        cases ht with
        | intro hd hs hc hb =>
          obtain ⟨b,hb⟩ := hc cap (List.mem_map.mpr ⟨(a,cap),hn,rfl⟩) op o ho
          exact ⟨b.labelAbort l,List.mem_append_left _ (install_has hn hb)⟩
      · obtain ⟨b,hb⟩ := ih hh hn
        exact ⟨b,List.mem_append_right _ hb⟩

theorem bindings_frameFree_member (ff : Bindings.FrameFree bs) (hm : b ∈ bs) : b.FrameFree := by
  induction bs with
  | nil => cases hm
  | cons x xs ih =>
    cases x with
    | mk ns c =>
      rcases List.mem_cons.mp hm with rfl | hm
      · exact ff.1
      · exact ih ff.2 hm

theorem ready_typed (hr : Ready l bs cs) (hh : BlockHandlersIndependent sig s A Γ es r bs)
    (ff : Bindings.FrameFree bs) (hn : ((Bindings.names bs).map Prod.fst).Nodup)
    (hf : l ∉ Scope.labels s) (hsig : sig.WellFormed) :
    FrameClausesTy sig (capScope l (Bindings.names bs) ++ s) A Γ
      (capRefs l (Bindings.names bs) ++ es) l r cs (Bindings.names bs) := by
  refine .intro (fun a cap hm op o ho => ready_complete hr hh hm ho) ?_ ?_
  · intro a op ts b hm
    obtain ⟨ns,t,hcs,cap,b0,hbinding,hname,hclause,_⟩ := ready_origin hr hm
    obtain ⟨rfl,_,_,ht⟩ := handler_inv (bindings_mem hh hbinding)
    cases ht with
    | intro hd hs hc hb =>
      obtain ⟨_,o,ho,he⟩ := hs cap op ts b0 hclause
      exact ⟨cap,o,names_binding_mem hbinding _ hname,ho,he⟩
  · intro a cap op o b hname ho hm
    obtain ⟨ns,t,hcs,cap0,b0,hbinding,hname0,hclause,rfl⟩ := ready_origin hr hm
    have hecap := Core.pair_unique hn (names_binding_mem hbinding _ hname0) hname
    subst cap0
    obtain ⟨rfl,_,_,ht⟩ := handler_inv (bindings_mem hh hbinding)
    cases ht with
    | intro hd hs hc hb =>
      obtain ⟨_,o0,ho0,he⟩ := hs cap op _ b0 hclause
      have heo := operation_unique hsig ho0 ho
      subst o0
      have hbody := hb cap op o b0 (List.mem_map.mpr ⟨(a,cap),hname0,rfl⟩) ho hclause l hf
      have hff : FrameFree b0 := clauses_frameFree_body (by
        have := bindings_frameFree_member ff hbinding
        exact this) hclause
      exact .effects (scope_weaken_comp hbody (labelAbort_frameFree_comp l b0 hff)
        (.abort l :: (capScope l (Bindings.names bs) ++ s))
        (Included.cons (show Included s (capScope l (Bindings.names bs) ++ s) from fun _ hx => List.mem_append_right _ hx)))
        (fun x hx => List.mem_append_right _ hx)

theorem ret_inv (h : CompTy sig s A Γ es (.ret v) (.ret t)) : ValTy sig s A Γ v t := by
  obtain ⟨q,hq,hs,_⟩ := expose h
  obtain ⟨u,rfl,hv⟩ := hq
  cases hs
  exact hv

theorem fn_body_inv (h : CompTy sig s A Γ es (.fn fs0 ts0 b) (.fn fs ts r)) :
    ts0 = ts ∧ Included fs0 fs ∧ CompTy sig s A (ts++Γ) fs0 b r := by
  obtain ⟨q,hq,hs,_⟩ := expose h
  obtain ⟨u,rfl,_,hb⟩ := hq
  cases hs with
  | refl => exact ⟨rfl,Included.refl _,hb⟩
  | fn he => exact ⟨rfl,he,hb⟩

theorem capEffects_included {s : Scope} {es : EffectSet} (he : ∀ c, Resource.capability c ∈ s → c ∈ es) :
    Included (s.filterMap fun r => match r with | .capability c => some c | .abort _ => none) es := by
  intro c hc
  obtain ⟨resource,hr,heq⟩ := List.mem_filterMap.mp hc
  cases resource with
  | capability ref => cases heq; exact he _ hr
  | abort l => cases heq

theorem ready_bindings_frameFree (hr : Ready l bs cs) (hok : Bindings.RuntimeOK bs) : Bindings.FrameFree bs := by
  induction hr with
  | nil => trivial
  | cons hr ih => exact ⟨hok.1,ih hok.2⟩

theorem preservation_typing (hsig : sig.WellFormed) (hs : Step allocated c c') :
    ∀ s A es r, CompTy sig s A [] es c r → RuntimeOK c → EnvOK A s → Included (Scope.labels s) allocated →
      CompTy sig s A [] es c' r := by
  induction hs with
  | pure hc =>
    intro s A es r h hok henv halloc
    obtain ⟨q,hq,_,cast⟩ := expose h
    obtain ⟨t,rfl,ht⟩ := hq
    exact cast es _ (.pure (Core.preservation (p := []) (by constructor <;> simp) ht hc))
  | pureReturn =>
    intro s A es r h hok henv halloc
    obtain ⟨q,hq,_,cast⟩ := expose h
    obtain ⟨t,rfl,ht⟩ := hq
    exact cast es _ (.ret (.pure (Core.ret_inv ht _ _ rfl rfl)))
  | letReturn =>
    intro s A es r h hok henv halloc
    obtain ⟨q,hq,_,cast⟩ := expose h
    obtain ⟨t,hv,hb⟩ := hq
    exact cast es _ (instantiate_typed hb (.cons (ret_inv hv) .nil))
  | forceThunk =>
    intro s A es r h hok henv halloc
    obtain ⟨q,hq,_,cast⟩ := expose h
    obtain ⟨captures,hv,he⟩ := hq
    cases hv with
    | thunk hi hw hb =>
      exact cast es _ (.effects (scope_weaken_comp hb hok s hi) (capEffects_included he))
  | beta hlen =>
    intro s A es r h hok henv halloc
    obtain ⟨q,hq,_,cast⟩ := expose h
    obtain ⟨fs,ts,hf,he,hvs⟩ := hq
    obtain ⟨rfl,hfs,hb⟩ := fn_body_inv hf
    exact cast es _ (.effects (instantiate_typed hb hvs) (hfs.trans he))
  | @destructure allocated l bs b cs hla hf hr =>
    intro s A es r h hok henv halloc
    obtain ⟨q,hq,_,cast⟩ := expose h
    obtain ⟨t,rfl,hw,hn,hh,hb⟩ := hq
    have hfl : l ∉ Scope.labels s := fun hm => hla (halloc _ hm)
    have hb0 := hb l hf hfl
    have hbody := abort_weaken_comp
      (scope_weaken_comp hb0 (instantiate_frameFree hok.2 (capValues_frameFree _ _))
        (.abort l :: (capScope l (Bindings.names bs) ++ s))
        (fun _ hm => List.mem_cons.mpr (Or.inr hm))) ((l,t)::A)
        (fun _ hm => List.mem_cons.mpr (Or.inr hm))
    exact cast es _ (.frame hfl hw hn
      (ready_typed hr hh (ready_bindings_frameFree hr hok.1) hn hfl hsig) hbody)
  | @perform e cs a op ts b allocated l cap vs ha hclause hlen =>
    intro s A es r h hok henv halloc
    obtain ⟨q,hq,_,cast⟩ := expose h
    obtain ⟨t,ns,rfl,hfresh,hw,hn,hcs,hbody⟩ := hq
    obtain ⟨he,hperform⟩ := context_runtimeOK_inv ha (by intro h; cases h) hok.2
    obtain ⟨inner,B,fs,q,hp,hgrow,hagrow,hegrow,hback,hcap,hbounds,henvGrow,replace⟩ := focus_typing hbody he hsig
    obtain ⟨q0,hp0,hsub,_⟩ := expose hp
    obtain ⟨ref,o,rfl,hv,href,ho,hargs,hwres⟩ := hp0
    cases hsub
    cases hv with
    | cap hm =>
      have hbase := hcap l a cap (abort_mem_labels (by simp)) hm
      have hname : (a,cap) ∈ ns := by
        simp only [List.mem_cons, reduceCtorEq, false_or, List.mem_append] at hbase
        rcases hbase with hm | hm
        · exact (capScope_mem hm).2
        · exact False.elim (hfresh (List.mem_flatMap.mpr ⟨_,hm,by simp [Resource.labels,CapRef.labels]⟩))
      cases hcs with
      | intro complete sound bodies =>
        obtain ⟨cap0,o0,hname0,ho0,hts⟩ := sound a op ts b hclause
        have hcapEq := Core.pair_unique hn hname0 hname
        subst cap0
        have hopEq := operation_unique hsig ho0 ho
        subst o0
        subst ts
        have hb := bodies a cap op o b hname ho hclause
        have hb' := CompTy.effects
          (abort_weaken_comp
            (scope_weaken_comp hb (clauses_frameFree_body hok.1 hclause) inner hgrow)
            B hagrow) hegrow
        exact cast es _ (.frame hfresh hw hn (.intro complete sound bodies)
          (replace _ (instantiate_typed hb' hargs)))
  | withReturn =>
    intro s A es r h hok henv halloc
    obtain ⟨q,hq,_,cast⟩ := expose h
    obtain ⟨t,ns,rfl,hfresh,hw,hn,hcs,hbody⟩ := hq
    have hv := scope_transport_val (ret_inv hbody) s hw
    exact cast es _ (.ret (abort_strengthen_val hv hok.2 hsig A (abort_frame_back hfresh)))
  | @abort allocated e l v cs ha =>
    intro s A es r h hok henv halloc
    obtain ⟨q,hq,_,cast⟩ := expose h
    obtain ⟨t,ns,rfl,hfresh,hw,hn,hcs,hbody⟩ := hq
    obtain ⟨he,hvff⟩ := context_runtimeOK_inv ha (by intro h; cases h) hok.2
    obtain ⟨inner,B,fs,q,hp,hgrow,hagrow,hegrow,hback,hcap,hbounds,henvGrow,replace⟩ := focus_typing hbody he hsig
    obtain ⟨q0,hp0,_,_⟩ := expose hp
    obtain ⟨u,t0,rfl,hmem,hm,hv,_⟩ := hp0
    have henvB := henvGrow (envOK_frame henv hfresh ns)
    have heq : t0 = t := henvB.2 l t0 t hmem (hagrow _ (by simp))
    subst t0
    have hv' := scope_transport_val hv s hw
    exact cast es _ (.ret (abort_strengthen_val hv' hvff hsig A
      (fun k u ha hm => abort_frame_back hfresh k u (hback k u ha (scope_frame_included s l ns _ hm)) hm)))
  | @context e c allocated c' ha hs ih =>
    intro s A es r h hok henv halloc
    obtain ⟨he,hcok⟩ := context_runtimeOK_inv ha (step_nonterminal hs) hok
    obtain ⟨inner,B,fs,q,hc,hgrow,hagrow,hegrow,hback,hcap,hbounds,henvGrow,replace⟩ := focus_typing h he hsig
    apply replace c'
    apply ih inner B fs q hc hcok (henvGrow henv)
    intro k hk
    rcases List.mem_append.mp (hbounds k hk) with hk | hk
    · exact List.mem_append_left _ (context_boundaries_labels e c k hk)
    · exact List.mem_append_right _ (halloc k hk)

theorem preservation (hsig : sig.WellFormed)
    (h : CompTy sig [] [] [] [] c r) (hok : RuntimeOK c) (hs : Step [] c c') :
    CompTy sig [] [] [] [] c' r ∧ RuntimeOK c' := by
  constructor
  · exact preservation_typing hsig hs [] [] [] r h hok
      ⟨by simp,by simp⟩ (by simp [Included,Scope.labels])
  · exact runtimeOK_step hs hok

end Lumo.Soundness.Effects
