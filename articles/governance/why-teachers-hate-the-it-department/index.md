---
layout: article
title: "Why Teachers Hate the IT Department?"
date: 2026-05-07 09:00:00 +0700
categories: governance
permalink: /governance/why-teachers-hate-the-it-department/
canonical_url: https://medium.com/educreation/why-teachers-hate-the-it-department-31cb7c86d7c9
original_publication: EduCreate on Medium
original_url: https://medium.com/educreation/why-teachers-hate-the-it-department-31cb7c86d7c9
featured: false
summary: "Because schools make teaching and IT play an endless game of capture the flag."
tags:
  - governance
  - school-leadership
  - educational-technology
  - data-privacy
image: /assets/images/why-teachers-hate-the-it-department-hero.png
image_alt: "A capture-the-flag game in a forest: a laughing teacher in red runs off holding a blue computer over her head, while a tired IT worker in blue douses a burning red server, and people in suits watch from the trees."
---

*Originally published in [EduCreate](https://medium.com/educreation/why-teachers-hate-the-it-department-31cb7c86d7c9) on Medium on 7 May 2026.*

---

*I hate to say it, but we’re not winning. Unfortunately, neither are the teachers.*

My point of view here is backend infrastructure: Google Workspace administration, systems governance, security policy, and school technology architecture. I care about teachers being able to teach without fighting the tools. I also know what sits underneath that apparent simplicity: compliance, identity management, data privacy, cybersecurity, procurement, backups, access control, and a huge amount of invisible labor that only becomes visible when something breaks.

That is the part schools often fail to understand. I know, it sounds jargony, but hear me out:

I was also a classroom teacher for several years, and because technology and systems came naturally to me, I was an absolute menace to the IT department. I knew enough to be helpful, enough to be dangerous, and enough to become deeply annoying whenever bad systems got in the way of teaching. I was also the loudest complainer when my text-to-speech extension, used by roughly 300 people worldwide, got blocked. So I am not writing this as someone standing politely outside the conflict. I have been on that muddy field waving my ‘jailbroken’ classroom PC with Kali Linux booted off a USB stick.

Teachers just want the frigging tech to work. If a lesson depends on a projector, a shared document, a video, a learning platform, an AI tool, a Chromebook cart, or a student login, then failure is not theoretical. It happens in front of thirty students. It burns time, changes the mood in the room, derails the already overloaded teacher, and turns a planned lesson into improvisation and crowd control. When a teacher says, “I just need this app unblocked,” or “I just need my students to log in,” the word just is carrying a lot of stress. From the classroom, the request seems simple. From the server room, it usually is not.

What looks like a minor request from a single teacher can touch half a dozen systems and obligations underneath the surface. The app may involve student data privacy, US federal policies like COPPA and FERPA, content filtering, vendor terms, account provisioning, OAuth scopes, device policies, parent access, or cybersecurity insurance requirements. The teacher is trying to get through a lesson. IT is trying to make sure that solving one immediate classroom problem does not quietly create a larger legal, operational, or security problem for the entire school. Both sides are trying to protect learning, but from very different kinds of failure.

This is where the relationship starts to go sideways. In most schools, the academic side has a visible structure. There are teachers, curriculum coordinators, heads of department, academic support specialists and principals. There are meetings, initiatives, line management, and some shared understanding that learning is a core institutional goal. IT often gets treated very differently. Instead of a grand chain of command, there is Dave…

Every school has some version of Dave. Dave knows the Wi-Fi, the Google Admin console, the broken printer, the student accounts, the email groups, the smartboards, the old staff who never got offboarded properly, the vendor that still has not signed the right agreement, and the one cart of devices that only charges if you prop the extension lead against a chair leg at an angle. Dave resets passwords, replies in the shortest most information-deprived messages, fixes cables, chases subscriptions, and somehow also ends up being the school’s accidental expert on identity, compliance, data protection, endpoint management, backups, and incident response. Dave is not a department. Dave is the institutional memory just waiting to be hit by a school bus.

It’s lonely to be Dave. The academic department gets language, hierarchy, leadership attention, planning time, and institutional legitimacy. IT gets tickets, emergencies, and late invitations to comment on decisions that have already been made. A new platform gets selected because it looked great in a demo. Teachers are told it will improve learning. Leadership announces it. Then the login and enrollment instructions get forwarded to IT with the expectation that the platform will launch by Monday. After all, that is why we went with the SaaS (Software as a Service) model. At that point IT is no longer part of strategy. IT is being asked to absorb the consequences of strategy.

> School leadership also tends to underestimate what compliance actually means. Policies like COPPA and FERPA are often treated as paperwork, something to check at the end of a purchasing process.

In reality, compliance is architecture. It affects which tools can be used, how accounts are created, what data can be stored, how parents can access records, what vendors are allowed to do with student information, how authentication works, who has administrative access, and whether the school can even say with confidence which apps are currently being used in classrooms. It also means being able to answer the parent who wants to know whether student data is being used for marketing and where the relevant privacy policy actually is. None of that is glamorous. None of it looks innovative in a school newsletter. No weekly roundup has ever left the building saying: “We now have 312 apps in active use, and this Thursday we approved teacher Rosaline’s brain-break platform of choice.” It should absolutely be GoNoodle, by the way.

This is where IT becomes unpopular. The person asking awkward questions about data retention, account ownership, least-privilege access, or vendor permissions is easy to experience as a naysayer. Teachers are trying to plan their weekly lesson plans. IT is asking where student data is stored, whether the vendor trains on user content, who owns the admin account, whether single sign-on is supported, and what the exit plan is if the platform is dropped two years from now. Those questions feel annoying. They are also exactly the questions that matter when schools are responsible for minors, records, family trust, and institutional liability.

The most cruel part is that fantastic IT work is boring and mostly invisible. Nobody notices when backups complete successfully. Nobody notices when a phishing email is blocked, when a risky OAuth request is denied, when accounts are provisioned correctly, or when an update is staged quietly after hours so teachers do not lose access during the school day. Infrastructure is supposed to disappear into the background.

> You don’t love a can opener because it is shiny and great to marvel at. You appreciate the fact that it gets the minestrone out of the can. That is what good infrastructure does.

The problem is that this invisibility creates a political trap. If IT works, it looks effortless. If IT fails, it looks incompetent. If IT says no, it looks obstructive. There is almost no natural visibility for prevention.

The labor only becomes visible when the roll-up projector screen hits the fan. That is when teacher files are locked by ransomware. That is when a platform outage lands in the middle of exams. That is when student data is exposed, or a compromised account starts sending phishing emails, or a former employee is found to still have access to files they should not even be able to see. Suddenly everyone wants to know how the systems work, and everyone has opinions about it. Suddenly there is money for external incident response teams, forensic review, emergency tools, and PR consultants. Ransomware mitigation is a huge business. Crisis cleanup always finds a budget. Prevention rarely does.

That is one of the most backwards things about school technology. There is always money when everything is on fire. There is much less patience for the boring work that would reduce the chance of a fire in the first place. Documentation gets deferred. Access cleanup gets deferred. Backup testing gets deferred. Governance gets deferred. Extra staffing gets deferred. Dave keeps carrying the whole thing until the day somebody important finally notices how much of the school is resting on duct tape, memory, and luck.

Teachers and IT are not enemies in this story. They are stuck on opposite sides of a badly designed structure. Teachers are trying to deliver high-quality learning. IT is trying to preserve safe, reliable access to the systems that make that learning possible. The shared goal is high-quality access to learning, delivered without chaos, preventable risk, or constant firefighting.

## What’s the fix?

The fix is to stop treating IT as a utility closet and start treating it as part of the school’s instructional infrastructure. IT needs to be included before tools are chosen, not after they are announced. Teachers need a clear process for requesting tools, not a black box that spits out no. Leadership needs to understand that privacy, identity, access control, backups, and security policy are not trivial. They are part of how a school functions. Most of all, the technology side needs some of the same seriousness the academic side already gets: structure, ownership, planning, documentation, staffing, and a seat at the table.

If schools treated IT with the same structural seriousness they give the academic side, every party would benefit. Teachers would spend less time wrestling with broken systems. IT would spend less time firefighting and more time building sane processes. Leadership would get fewer nasty surprises. Students would get more reliable access to learning. And Dave might finally get some friends.

The tragedy is that schools usually learn this only after a breach, an outage, or a ransomware incident. By then the lesson is obvious: The backend mattered all along, the invisible labor mattered all along, the people trying to hold the system together were not blocking the mission. They were trying, often inarticulately and with too little support, to protect it.

That is why teachers hate the IT department. They meet IT at the point of friction inside a school structure that only notices backend infrastructure when it is already on fire.

I am Dave. I mean Arttu, and for the past two years I’ve had my head and shoulders deep in the backends of educational institutions, and this is my attempt to shed some light on that invisible work.

If your school is wrestling with Google Workspace, access control, backend governance, or education IT risk, you can find my background and contact details on [working-draft.org/arttu](/arttu/).
